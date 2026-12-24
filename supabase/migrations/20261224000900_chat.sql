-- The AI receptionist, one-time codes and handover to a person.

alter table app.conversations
  -- One reply at a time. A turn that crashes gives up its place at turn_until.
  add column turn_id uuid,
  add column turn_until timestamptz,
  add constraint conversations_turn_has_an_end check ((turn_id is null) = (turn_until is null));

-- What is waiting for the owner.
create index conversations_waiting on app.conversations (shop_id, last_message_at desc) where ai_paused;

-- Only the newest code in a conversation counts, so asking again ends the last.
create index on app.verification_codes (shop_id, conversation_id, created_at desc) where used_at is null;

-- Emails the shop's owners without the visitor's role ever seeing an address.
-- The wording is fixed by the server and holds nothing the client typed.
create function app.queue_owner_email(message_kind text, message_subject text, message_body text, message_key text)
returns setof uuid
language sql security definer set search_path = ''
as $$
  insert into app.outbound_messages (shop_id, kind, to_address, subject, body, dedupe_key)
  select m.shop_id, message_kind, u.email, message_subject, message_body, message_key || ':' || m.id
  from app.shop_members m
  join auth.users u on u.id = m.user_id
  where m.shop_id = app.current_shop_id() and m.role = 'owner' and u.email is not null
  on conflict (shop_id, dedupe_key) do nothing
  returning id
$$;

-- The database checks the parts of a client's own change that must never slip:
-- whose booking it is, that they proved it, and that it is still open.
-- Answers: ok, not_verified, not_found, not_open, too_late.
create function app.client_change_booking(
  chat uuid, booking uuid, at_time timestamptz,
  to_barber uuid default null, new_start timestamptz default null, new_end timestamptz default null,
  new_pence integer default null
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  shop uuid := app.current_shop_id();
  who uuid;
  b app.bookings;
  cutoff integer;
begin
  select client_id into who from app.conversations
  where id = chat and shop_id = shop and verified_until > at_time;
  if who is null then return 'not_verified'; end if;

  select * into b from app.bookings where id = booking and shop_id = shop and client_id = who;
  if not found then return 'not_found'; end if;
  -- Barbers first and in order, like every other booking change.
  perform 1 from app.barbers
  where shop_id = shop and id in (b.barber_id, coalesce(to_barber, b.barber_id)) order by id for update;
  select * into b from app.bookings where id = booking and barber_id = b.barber_id for update;
  if not found then return 'not_found'; end if;
  if b.status <> 'confirmed' then return 'not_open'; end if;

  select cancel_cutoff_minutes into cutoff from app.shops where id = shop;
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

-- A booking's private link must outlive the appointment, wherever it moves to.
create function app.extend_booking_links() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update app.booking_links set expires_at = new.ends_at + interval '7 days'
  where booking_id = new.id and expires_at < new.ends_at + interval '7 days';
  return null;
end;
$$;
create trigger extend_links after update of ends_at on app.bookings
  for each row when (new.ends_at > old.ends_at) execute function app.extend_booking_links();

revoke execute on all functions in schema app from public;
grant execute on function
  app.queue_owner_email(text, text, text, text),
  app.client_change_booking(uuid, uuid, timestamptz, uuid, timestamptz, timestamptz, integer)
  to shop_visitor;
