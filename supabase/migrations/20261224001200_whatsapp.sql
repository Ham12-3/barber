-- WhatsApp: which number belongs to which shop, who is writing, and what it costs.

-- Added by us when a shop is connected, never by the shop. Otherwise an owner
-- could claim a number that belongs to someone else and read its messages.
create table app.whatsapp_numbers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null unique references app.shops (id) on delete cascade,
  -- Meta's id for the number. Every webhook names it, and it chooses the shop.
  phone_number_id text not null unique check (phone_number_id ~ '^[0-9]{5,30}$'),
  display_number text not null check (display_number ~ '^\+[0-9]{7,15}$'),
  created_at timestamptz not null default now(),
  unique (shop_id, id)
);

alter table app.shops
  add column whatsapp_cap_pence integer not null default 2000 check (whatsapp_cap_pence >= 0);

alter table app.client_channels
  -- Meta's own id for the person. It changes when a phone number passes to
  -- someone new, so it is what says who they are. The number is only where to
  -- write to.
  add column provider_user_id text,
  add unique (shop_id, channel, provider_user_id);

alter table app.conversations
  add column whatsapp_user text,
  -- Their number, or Meta's id for them if they hide it.
  add column whatsapp_to text,
  -- Free-form messages are allowed for 24 hours after this.
  add column last_client_at timestamptz,
  -- Set while a message is waiting for the assistant, so a crash loses nothing.
  add column answer_due_at timestamptz,
  add column answer_tries smallint not null default 0,
  -- The last message that has been dealt with. A new one can arrive while the
  -- assistant is still answering the one before.
  add column answered_to bigint not null default 0,
  -- They sent STOP. Nothing but answers to their own messages after this.
  add column stopped_at timestamptz,
  add constraint conversations_whatsapp_only check (channel = 'whatsapp' or (whatsapp_user is null and whatsapp_to is null));
create index conversations_answer_due on app.conversations (shop_id, answer_due_at) where answer_due_at is not null;

alter table app.outbound_messages
  -- A chat message sent over WhatsApp. Its text stays in one place.
  add column message_id uuid,
  -- What the provider said, as a code. Never text, an address or a token.
  add column failure text,
  add foreign key (shop_id, message_id) references app.messages (shop_id, id) on delete cascade;
create index on app.outbound_messages (message_id) where message_id is not null;

alter table app.usage_records
  add column outbound_message_id uuid,
  add foreign key (shop_id, outbound_message_id) references app.outbound_messages (shop_id, id)
    on delete set null (outbound_message_id);
create unique index on app.usage_records (outbound_message_id);

create function app.shop_id_for_whatsapp_number(wanted text) returns uuid
language sql stable security definer set search_path = ''
as $$ select shop_id from app.whatsapp_numbers where phone_number_id = wanted $$;

-- The client behind a WhatsApp chat, added if they are new. Who they are comes
-- only from the chat, which a verified webhook filled in. Null if they are new
-- and no name was given. Call it holding the lock for this person.
create function app.whatsapp_client(chat uuid, client_name text, at_time timestamptz) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  shop uuid := app.current_shop_id();
  c app.conversations;
  who uuid;
begin
  select * into c from app.conversations
  where id = chat and shop_id = shop and channel = 'whatsapp' and whatsapp_user is not null;
  if not found then return null; end if;
  select client_id into who from app.client_channels
  where shop_id = shop and channel = 'whatsapp' and provider_user_id = c.whatsapp_user;
  if who is null then
    if client_name is null then return null; end if;
    insert into app.clients (shop_id, name) values (shop, client_name) returning id into who;
    insert into app.client_channels (shop_id, client_id, channel, address, provider_user_id, verified_at)
    values (shop, who, 'whatsapp', c.whatsapp_to, c.whatsapp_user, at_time);
  end if;
  update app.conversations set client_id = who, verified_until = at_time + interval '30 minutes' where id = chat;
  return who;
end;
$$;

-- Email if we have one, or else WhatsApp. Never both.
create function app.client_address(who uuid, out via app.delivery_channel, out address text)
language sql stable security definer set search_path = ''
as $$
  select case when c.email is not null then 'email' else 'whatsapp' end::app.delivery_channel,
         coalesce(c.email, ch.address)
  from app.clients c
  left join app.client_channels ch on ch.client_id = c.id and ch.channel = 'whatsapp' and not exists (
    select 1 from app.conversations v
    where v.shop_id = c.shop_id and v.whatsapp_user = ch.provider_user_id and v.stopped_at is not null)
  where c.id = who
    and c.shop_id = coalesce(app.current_shop_id(), c.shop_id)
  limit 1
$$;

-- As before, but for clients who are only on WhatsApp too.
create or replace function app.queue_booking_emails() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  dest record;
  what text;
begin
  if tg_op = 'INSERT' then
    if new.status = 'confirmed' then what := 'booking_confirmed'; end if;
  elsif old.status = 'confirmed' and new.status = 'cancelled' then
    what := 'booking_cancelled';
  elsif old.status = 'confirmed' and new.status = 'confirmed'
    and (old.starts_at, old.barber_id) is distinct from (new.starts_at, new.barber_id) then
    what := 'booking_moved';
  end if;

  -- Anything not yet sent is now out of date, the reminder included.
  if tg_op = 'UPDATE' and (what is not null or new.status <> 'confirmed') then
    update app.outbound_messages set status = 'cancelled' where booking_id = new.id and status = 'queued';
  end if;
  if what is null or new.client_id is null or new.starts_at <= now() then
    return null;
  end if;
  select * into dest from app.client_address(new.client_id);
  if dest.address is null then return null; end if;

  -- A change made in a WhatsApp chat is answered there, with the same details.
  if dest.via = 'email' or coalesce(current_setting('app.told_in_chat', true), '') <> 'yes' then
    insert into app.outbound_messages (shop_id, channel, kind, client_id, booking_id, to_address, dedupe_key)
    values (new.shop_id, dest.via, what, new.client_id, new.id, dest.address,
            what || ':' || new.id || ':' || pg_current_xact_id()::text)
    on conflict (shop_id, dedupe_key) do nothing;
  end if;
  -- Less than a day away, the message above is reminder enough.
  if what <> 'booking_cancelled' and new.starts_at > now() + interval '24 hours' then
    insert into app.outbound_messages (shop_id, channel, kind, client_id, booking_id, to_address, send_after, dedupe_key)
    values (new.shop_id, dest.via, 'booking_reminder', new.client_id, new.id, dest.address, new.starts_at - interval '24 hours',
            'booking_reminder:' || new.id || ':' || extract(epoch from new.starts_at)::bigint)
    -- Moved away and back again.
    on conflict (shop_id, dedupe_key) do update set status = 'queued' where outbound_messages.status = 'cancelled';
  end if;
  return null;
end;
$$;

-- As before, and forgets their WhatsApp number everywhere.
create or replace function app.delete_client_data(who uuid, suppression_hash text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  shop uuid;
  address text;
  chats uuid[];
  person text;
begin
  select shop_id, email into shop, address from app.clients
  where id = who and anonymised_at is null and shop_id in (select app.owned_shop_ids());
  if shop is null then return 'not_found'; end if;
  -- The same locks as booking and joining the waitlist.
  perform pg_advisory_xact_lock(hashtextextended(shop || ':' || coalesce(address, ''), 0));
  for person in
    select provider_user_id from app.client_channels
    where client_id = who and provider_user_id is not null order by provider_user_id
  loop
    perform pg_advisory_xact_lock(hashtextextended(shop || ':whatsapp:' || person, 0));
  end loop;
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
  -- If they write again it is a new chat, with someone we don't know.
  update app.conversations set
    whatsapp_user = null, whatsapp_to = null, last_client_at = null, answer_due_at = null, stopped_at = null,
    session_token_hash = 'deleted:' || id
    where id = any (chats) and channel = 'whatsapp';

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
    to_address = '', subject = '', body = '', provider_message_id = null,
    status = case when status in ('queued', 'sending') then 'cancelled' else status end
    where client_id = who;
  update app.clients set name = 'Deleted client', email = null, anonymised_at = now() where id = who;
  insert into app.audit_log (shop_id, actor_type, actor_id, action, target_type, target_id)
  values (shop, 'staff', (select auth.uid()), 'client.deleted', 'client', who);
  return 'ok';
end;
$$;

alter table app.whatsapp_numbers enable row level security;
create policy one_shop on app.whatsapp_numbers for select to shop_visitor, job_runner
  using (shop_id = (select app.current_shop_id()));
create policy owner_read on app.whatsapp_numbers for select to authenticated
  using (shop_id in (select app.owned_shop_ids()));
grant select on app.whatsapp_numbers to shop_visitor, job_runner, authenticated;

-- The webhook works as a job: it saves the message and who sent it.
grant insert on app.conversations, app.messages, app.consent_records to job_runner;
grant update, delete on app.client_channels to job_runner;
grant delete on app.webhook_events to job_runner;
-- A message that never went costs nothing. AI costs can never be removed.
grant delete on app.usage_records to job_runner;
create policy only_messages on app.usage_records as restrictive for delete to job_runner
  using (kind = 'whatsapp');

revoke execute on all functions in schema app from public;
grant execute on function app.shop_id_for_whatsapp_number(text) to job_runner;
grant execute on function app.whatsapp_client(uuid, text, timestamptz) to shop_visitor;
grant execute on function app.client_address(uuid) to shop_visitor, job_runner;
