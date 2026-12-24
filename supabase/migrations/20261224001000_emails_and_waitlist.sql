-- Booking emails, clients managing a booking from their link, and the waitlist.

-- Emails -----------------------------------------------------------------

alter table app.outbound_messages
  -- Emails to clients are written when they are sent, from the booking or offer
  -- as it is then. So nothing out of date goes out, and no private link is kept
  -- here. Only emails to owners store their text.
  alter column body set default '',
  add column slot_offer_id uuid,
  add column waitlist_entry_id uuid,
  -- A deleted booking takes its emails with it.
  drop constraint outbound_messages_shop_id_booking_id_fkey,
  add constraint outbound_messages_shop_id_booking_id_fkey
    foreign key (shop_id, booking_id) references app.bookings (shop_id, id) on delete cascade,
  add foreign key (shop_id, slot_offer_id) references app.slot_offers (shop_id, id),
  add foreign key (shop_id, waitlist_entry_id) references app.waitlist_entries (shop_id, id);
create index on app.outbound_messages (booking_id) where status = 'queued';

-- A link that was emailed to the client's saved address proves they own it. One
-- shown on screen after booking does not, because anyone can type any email.
alter table app.booking_links add column by_email boolean not null default false;

-- Queues every booking email in the same transaction as the change, whoever
-- made it. Barbers never see the address, and no screen can forget to send one.
create function app.queue_booking_emails() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  address text;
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
  select email into address from app.clients where id = new.client_id;
  if address is null then return null; end if;

  insert into app.outbound_messages (shop_id, kind, client_id, booking_id, to_address, dedupe_key)
  values (new.shop_id, what, new.client_id, new.id, address,
          what || ':' || new.id || ':' || pg_current_xact_id()::text)
  on conflict (shop_id, dedupe_key) do nothing;
  -- Less than a day away, the email above is reminder enough.
  if what <> 'booking_cancelled' and new.starts_at > now() + interval '24 hours' then
    insert into app.outbound_messages (shop_id, kind, client_id, booking_id, to_address, send_after, dedupe_key)
    values (new.shop_id, 'booking_reminder', new.client_id, new.id, address, new.starts_at - interval '24 hours',
            'booking_reminder:' || new.id || ':' || extract(epoch from new.starts_at)::bigint)
    -- Moved away and back again.
    on conflict (shop_id, dedupe_key) do update set status = 'queued' where outbound_messages.status = 'cancelled';
  end if;
  return null;
end;
$$;
create trigger queue_emails after insert or update of status, starts_at, barber_id on app.bookings
  for each row execute function app.queue_booking_emails();

-- Clients changing their own booking --------------------------------------

-- Shared by chat and email links. Not granted to anyone: the two functions
-- below prove who is asking first. Answers: ok, not_found, not_open, too_late.
create function app.apply_client_change(
  booking uuid, at_time timestamptz, to_barber uuid, new_start timestamptz, new_end timestamptz, new_pence integer
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  b app.bookings;
  cutoff integer;
begin
  select * into b from app.bookings where id = booking;
  if not found then return 'not_found'; end if;
  -- Barbers first and in order, like every other booking change.
  perform 1 from app.barbers
  where shop_id = b.shop_id and id in (b.barber_id, coalesce(to_barber, b.barber_id)) order by id for update;
  select * into b from app.bookings where id = booking and barber_id = b.barber_id for update;
  if not found then return 'not_found'; end if;
  if b.status <> 'confirmed' then return 'not_open'; end if;

  select cancel_cutoff_minutes into cutoff from app.shops where id = b.shop_id;
  if b.starts_at < at_time + make_interval(mins => cutoff) then return 'too_late'; end if;

  if new_start is null then
    update app.bookings set status = 'cancelled', cancelled_at = at_time, cancelled_by = 'client'
    where id = booking;
  else
    update app.bookings set
      barber_id = to_barber, starts_at = new_start, ends_at = new_end, price_pence = new_pence
    where id = booking;
  end if;
  return 'ok';
end;
$$;

create or replace function app.client_change_booking(
  chat uuid, booking uuid, at_time timestamptz,
  to_barber uuid default null, new_start timestamptz default null, new_end timestamptz default null,
  new_pence integer default null
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  shop uuid := app.current_shop_id();
  who uuid;
begin
  select client_id into who from app.conversations
  where id = chat and shop_id = shop and verified_until > at_time;
  if who is null then return 'not_verified'; end if;
  if not exists (select 1 from app.bookings where id = booking and shop_id = shop and client_id = who) then
    return 'not_found';
  end if;
  return app.apply_client_change(booking, at_time, to_barber, new_start, new_end, new_pence);
end;
$$;

-- Whoever holds a booking's private link may change that booking and no other.
create function app.link_change_booking(
  link_hash text, at_time timestamptz,
  to_barber uuid default null, new_start timestamptz default null, new_end timestamptz default null,
  new_pence integer default null
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  linked uuid;
begin
  select booking_id into linked from app.booking_links
  where token_hash = link_hash and shop_id = app.current_shop_id() and expires_at > now();
  if linked is null then return 'not_found'; end if;
  return app.apply_client_change(linked, at_time, to_barber, new_start, new_end, new_pence);
end;
$$;

-- The waitlist ------------------------------------------------------------

alter table app.waitlist_entries
  -- What to call them on a booking. Empty uses the name on their record.
  add column name text check (length(name) between 1 and 120),
  -- Opens the page where they can leave the list.
  add column token_hash text unique;

-- Time given back by a booking that was cancelled or moved. Each row is worked
-- through once: offered to up to 3 people in turn, then left on public sale.
create table app.freed_slots (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  barber_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  booking_id uuid not null,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, barber_id) references app.barbers (shop_id, id),
  foreign key (shop_id, booking_id) references app.bookings (shop_id, id) on delete cascade,
  check (ends_at > starts_at)
);
create index on app.freed_slots (shop_id, starts_at) where done_at is null;

alter table app.slot_offers
  add column freed_slot_id uuid,
  -- Held at this price, whatever changes while the offer is open.
  add column price_pence integer not null check (price_pence >= 0),
  add foreign key (shop_id, freed_slot_id) references app.freed_slots (shop_id, id),
  -- At most one offer for each turn, however many jobs run at once.
  add constraint slot_offers_one_per_turn unique (freed_slot_id, round);

create function app.note_freed_slot() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into app.freed_slots (shop_id, barber_id, starts_at, ends_at, booking_id)
  values (old.shop_id, old.barber_id, old.starts_at, old.ends_at, old.id);
  return null;
end;
$$;
create trigger note_freed_slot after update of status, starts_at, barber_id on app.bookings
  for each row when (
    old.status = 'confirmed' and old.starts_at > now()
    and (new.status = 'cancelled'
      or (new.status = 'confirmed' and (old.starts_at, old.barber_id) is distinct from (new.starts_at, new.barber_id)))
  ) execute function app.note_freed_slot();

-- Which shop a link belongs to, before the server has chosen one.
create function app.shop_id_for_offer(wanted_hash text) returns uuid
language sql stable security definer set search_path = ''
as $$ select shop_id from app.slot_offers where token_hash = wanted_hash $$;
create function app.shop_id_for_waitlist_link(wanted_hash text) returns uuid
language sql stable security definer set search_path = ''
as $$ select shop_id from app.waitlist_entries where token_hash = wanted_hash $$;

alter table app.freed_slots enable row level security;
create policy one_shop on app.freed_slots for all to shop_visitor, job_runner
  using (shop_id = (select app.current_shop_id()))
  with check (shop_id = (select app.current_shop_id()));
create policy owner_all on app.freed_slots for all to authenticated
  using (shop_id in (select app.owned_shop_ids()))
  with check (shop_id in (select app.owned_shop_ids()));
grant select, update on app.freed_slots to job_runner;
grant select on app.freed_slots to authenticated;

revoke execute on all functions in schema app from public;
grant execute on function
  app.link_change_booking(text, timestamptz, uuid, timestamptz, timestamptz, integer),
  app.shop_id_for_offer(text), app.shop_id_for_waitlist_link(text)
  to shop_visitor;
