-- Row level security and permissions.
--
-- Two layers apply to every query. A role first needs permission for the action
-- on the table (the grants). Row level security then limits which rows it can
-- touch. Anything not listed here is refused.

-- Which shops and which barber the signed-in person belongs to. These read
-- shop_members with raised rights so that its own policy does not call itself.
create function app.owned_shop_ids() returns setof uuid
language sql stable security definer set search_path = ''
as $$ select shop_id from app.shop_members where user_id = (select auth.uid()) and role = 'owner' $$;

create function app.member_shop_ids() returns setof uuid
language sql stable security definer set search_path = ''
as $$ select shop_id from app.shop_members where user_id = (select auth.uid()) $$;

create function app.own_barber_ids() returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select barber_id from app.shop_members
  where user_id = (select auth.uid()) and barber_id is not null
$$;

-- The one shop a visitor or job may touch, set by the server per transaction.
create function app.current_shop_id() returns uuid
language sql stable set search_path = ''
as $$ select nullif(current_setting('app.shop_id', true), '')::uuid $$;

-- The only thing a visitor can learn before the server has chosen a shop.
create function app.shop_id_for_slug(wanted text) returns uuid
language sql stable security definer set search_path = ''
as $$ select id from app.shops where slug = wanted $$;

create function app.all_shop_ids() returns setof uuid
language sql stable security definer set search_path = ''
as $$ select id from app.shops $$;

revoke execute on all functions in schema app from public;
grant execute on function app.owned_shop_ids(), app.member_shop_ids(), app.own_barber_ids() to authenticated;
grant execute on function app.current_shop_id() to shop_visitor, job_runner;
grant execute on function app.shop_id_for_slug(text) to shop_visitor;
grant execute on function app.all_shop_ids() to job_runner;
-- Postgres lets everyone run new functions by default, so every later migration
-- that adds one must repeat the revoke above. A test checks this.

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'app' loop
    execute format('alter table app.%I enable row level security', t);
  end loop;
end;
$$;

-- Owners: everything in their own shop, within the grants below.
do $$
declare t text;
begin
  foreach t in array array[
    'barbers', 'services', 'barber_services', 'working_hours', 'time_off', 'clients',
    'client_channels', 'conversations', 'messages', 'waitlist_entries', 'slot_offers',
    'winback_messages', 'bookings', 'booking_links', 'busy_periods', 'consent_records',
    'marketing_suppressions', 'outbound_messages', 'usage_records', 'audit_log', 'shop_members'
  ] loop
    execute format(
      'create policy owner_all on app.%I for all to authenticated
         using (shop_id in (select app.owned_shop_ids()))
         with check (shop_id in (select app.owned_shop_ids()))', t);
  end loop;
end;
$$;
create policy owner_all on app.shops for all to authenticated
  using (id in (select app.owned_shop_ids()))
  with check (id in (select app.owned_shop_ids()));

grant select, update on app.shops to authenticated;
grant select, insert, update on
  app.barbers, app.services, app.clients, app.conversations, app.waitlist_entries,
  app.slot_offers, app.winback_messages, app.bookings, app.booking_links,
  app.outbound_messages to authenticated;
grant select, insert, update, delete on
  app.barber_services, app.working_hours, app.time_off to authenticated;
grant select, insert on
  app.messages, app.consent_records, app.marketing_suppressions, app.usage_records,
  app.audit_log to authenticated;
grant select on app.shop_members, app.client_channels, app.busy_periods to authenticated;

-- Barbers: read the shop's set-up and their own bookings. Client records, and
-- so all contact details, stay out of reach.
create policy member_read on app.shops for select to authenticated
  using (id in (select app.member_shop_ids()));
do $$
declare t text;
begin
  foreach t in array array['barbers', 'services', 'barber_services', 'working_hours'] loop
    execute format(
      'create policy member_read on app.%I for select to authenticated
         using (shop_id in (select app.member_shop_ids()))', t);
  end loop;
end;
$$;
create policy own_membership_read on app.shop_members for select to authenticated
  using (user_id = (select auth.uid()));
create policy own_bookings_read on app.bookings for select to authenticated
  using (barber_id in (select app.own_barber_ids()));
create policy own_time_off_read on app.time_off for select to authenticated
  using (barber_id in (select app.own_barber_ids()));

-- Visitors and jobs: one shop, chosen by the server.
do $$
declare t text;
begin
  foreach t in array array[
    'barbers', 'services', 'barber_services', 'working_hours', 'time_off', 'clients',
    'client_channels', 'conversations', 'messages', 'verification_codes', 'waitlist_entries',
    'slot_offers', 'winback_messages', 'bookings', 'booking_links', 'booking_proposals',
    'busy_periods', 'consent_records', 'marketing_suppressions', 'outbound_messages',
    'usage_records', 'rate_limits', 'audit_log'
  ] loop
    execute format(
      'create policy one_shop on app.%I for all to shop_visitor, job_runner
         using (shop_id = (select app.current_shop_id()))
         with check (shop_id = (select app.current_shop_id()))', t);
  end loop;
end;
$$;
create policy one_shop on app.shops for select to shop_visitor, job_runner
  using (id = (select app.current_shop_id()));
create policy matched_or_unmatched on app.webhook_events for all to job_runner
  using (shop_id is null or shop_id = (select app.current_shop_id()))
  with check (shop_id is null or shop_id = (select app.current_shop_id()));

grant select on
  app.shops, app.barbers, app.services, app.barber_services, app.working_hours, app.time_off,
  app.busy_periods, app.client_channels, app.winback_messages to shop_visitor;
grant select, insert on
  app.clients, app.messages, app.consent_records, app.marketing_suppressions,
  app.outbound_messages, app.audit_log to shop_visitor;
grant select, insert, update on
  app.conversations, app.verification_codes, app.waitlist_entries, app.bookings,
  app.booking_links, app.booking_proposals, app.usage_records, app.rate_limits to shop_visitor;
grant select, update on app.slot_offers to shop_visitor;
-- Locking a barber's row while booking needs an update right. Limiting it to
-- one harmless column keeps the rest of the row read-only.
grant update (updated_at) on app.barbers to shop_visitor;

grant select on
  app.shops, app.barbers, app.services, app.barber_services, app.working_hours, app.time_off,
  app.busy_periods, app.client_channels, app.consent_records, app.marketing_suppressions to job_runner;
grant select, insert, update on
  app.bookings, app.booking_links, app.waitlist_entries, app.slot_offers, app.winback_messages,
  app.outbound_messages, app.usage_records, app.webhook_events to job_runner;
grant select, update on app.clients, app.conversations to job_runner;
grant select, insert on app.audit_log to job_runner;
grant select, delete on
  app.messages, app.verification_codes, app.booking_proposals, app.rate_limits to job_runner;
grant update (updated_at) on app.barbers to job_runner;
