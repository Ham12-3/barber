-- Win-back messages, opting out by link, and deleting a client's data.

alter table app.winback_messages
  add column written_by text not null default 'template' check (written_by in ('ai', 'template')),
  -- "Not this time" hides someone for a while, with or without a draft.
  add column dismissed_at timestamptz,
  -- Opens the page that turns marketing off. Never expires.
  add column unsubscribe_hash text unique,
  add constraint winback_messages_dismissed check ((status = 'dismissed') = (dismissed_at is not null));

-- Only one message being prepared for each client.
create unique index winback_messages_one_in_hand on app.winback_messages (client_id)
  where status in ('draft', 'approved');

-- Each message can win a client back once. Cancelling lets it count again.
create unique index bookings_one_win_per_message on app.bookings (winback_message_id)
  where credited_to = 'winback' and status <> 'cancelled';

alter table app.outbound_messages
  add column winback_message_id uuid,
  add foreign key (shop_id, winback_message_id) references app.winback_messages (shop_id, id);

create function app.shop_id_for_unsubscribe(wanted_hash text) returns uuid
language sql stable security definer set search_path = ''
as $$ select shop_id from app.winback_messages where unsubscribe_hash = wanted_hash $$;

-- Chats that are this client's: verified as them, led to their booking, or
-- mention their email. Runs with the caller's own rights.
create function app.client_conversation_ids(who uuid) returns setof uuid
language sql stable set search_path = ''
as $$
  select c.id from app.conversations c join app.clients p on p.id = who and p.shop_id = c.shop_id
  where c.client_id = who
    or exists (select 1 from app.bookings b where b.conversation_id = c.id and b.client_id = who)
    or exists (
      select 1 from app.messages m
      where m.conversation_id = c.id and p.email is not null
        and strpos(lower(m.content || coalesce(m.tool_data::text, '')), p.email) > 0)
$$;

-- Removes everything that says who a client is. Their past bookings stay, with
-- no name, so the diary and the results still add up. The hash keeps an opt-out
-- working if the same email is ever typed in again.
--
-- Rows are locked in the same order as everywhere else: waitlist entries, then
-- offers, then bookings, then the client.
create function app.delete_client_data(who uuid, suppression_hash text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  shop uuid;
  address text;
  chats uuid[];
begin
  select shop_id, email into shop, address from app.clients
  where id = who and anonymised_at is null and shop_id in (select app.owned_shop_ids());
  if shop is null then return 'not_found'; end if;
  -- The same lock as booking and joining the waitlist with this email.
  perform pg_advisory_xact_lock(hashtextextended(shop || ':' || coalesce(address, ''), 0));
  perform 1 from app.waitlist_entries where client_id = who order by id for update;
  perform 1 from app.slot_offers o join app.waitlist_entries e on e.id = o.waitlist_entry_id
    where e.client_id = who order by o.id for update of o;
  perform 1 from app.bookings where client_id = who order by id for update;
  perform 1 from app.clients where id = who and anonymised_at is null for update;
  if not found then return 'not_found'; end if;
  if exists (select 1 from app.bookings where client_id = who and status = 'confirmed' and ends_at > now()) then
    return 'has_booking';
  end if;

  if address is not null and not coalesce((
    select granted from app.consent_records where client_id = who and purpose = 'marketing_email'
    order by position desc limit 1), true) then
    insert into app.marketing_suppressions (shop_id, email_hash) values (shop, suppression_hash)
    on conflict (shop_id, email_hash) do nothing;
  end if;

  -- Found before the email goes, because some are matched by it.
  select coalesce(array_agg(id), '{}') into chats from app.client_conversation_ids(who) as id;
  delete from app.messages where conversation_id = any (chats);
  delete from app.booking_proposals where conversation_id = any (chats);
  delete from app.verification_codes where client_id = who or conversation_id = any (chats);
  update app.conversations set verified_until = null where client_id = who;

  update app.slot_offers o set status = 'withdrawn'
    from app.waitlist_entries e where e.id = o.waitlist_entry_id and e.client_id = who and o.status = 'open';
  update app.waitlist_entries set
    name = null, token_hash = null, status = case when status = 'waiting' then 'left' else status end
    where client_id = who;
  delete from app.booking_links l using app.bookings b where b.id = l.booking_id and b.client_id = who;
  update app.bookings set name_on_booking = 'Deleted client', request_key = null where client_id = who;
  delete from app.client_channels where client_id = who;
  update app.winback_messages set
    draft = '', final_text = case when final_text is not null then '' end,
    dismissed_at = case when status in ('draft', 'approved') then now() else dismissed_at end,
    status = case when status in ('draft', 'approved') then 'dismissed' else status end
    where client_id = who;
  update app.outbound_messages set
    to_address = '', subject = '', body = '',
    status = case when status in ('queued', 'sending') then 'cancelled' else status end
    where client_id = who;
  update app.clients set name = 'Deleted client', email = null, anonymised_at = now() where id = who;
  insert into app.audit_log (shop_id, actor_type, actor_id, action, target_type, target_id)
  values (shop, 'staff', (select auth.uid()), 'client.deleted', 'client', who);
  return 'ok';
end;
$$;

revoke execute on all functions in schema app from public;
grant execute on function app.shop_id_for_unsubscribe(text) to shop_visitor;
grant execute on function app.client_conversation_ids(uuid), app.delete_client_data(uuid, text) to authenticated;
