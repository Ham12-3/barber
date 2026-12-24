-- Making, moving and marking bookings.

alter table app.bookings
  -- When the barber marked it done, if that was before the booked end.
  add column finished_at timestamptz,
  -- Made up by the browser for each form, so a double tap books once.
  add column request_key uuid,
  -- The marketing box was ticked. For an email that was already a client this
  -- is only a request: nobody has proved they own the address yet.
  add column marketing_requested boolean not null default false,
  add constraint bookings_one_per_request unique (shop_id, request_key),
  add constraint bookings_finished_only_when_completed
    check (finished_at is null or status = 'completed');

-- A no-show gives the rest of its time back, and so does finishing early, so
-- the barber can take a walk-in.
create or replace function app.sync_booking_busy_period() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  busy_until timestamptz := greatest(
    least(new.ends_at, coalesce(new.finished_at, new.ends_at)),
    new.starts_at + interval '1 minute'
  );
begin
  if new.status in ('cancelled', 'no_show') then
    delete from app.busy_periods where booking_id = new.id;
  else
    insert into app.busy_periods (shop_id, barber_id, during, kind, booking_id)
    values (new.shop_id, new.barber_id, tstzrange(new.starts_at, busy_until), 'booking', new.id)
    on conflict (booking_id) do update
      set barber_id = excluded.barber_id, during = excluded.during;
  end if;
  return null;
end;
$$;
drop trigger sync_busy_period on app.bookings;
create trigger sync_busy_period
  after insert or update of barber_id, starts_at, ends_at, status, finished_at on app.bookings
  for each row execute function app.sync_booking_busy_period();

-- Barbers may add bookings to their own chair, but still cannot update the
-- table. The functions below are the only way staff change a booking, and they
-- touch nothing but its time, barber and status.
create policy own_chair_insert on app.bookings for insert to authenticated
  with check (
    shop_id in (select app.member_shop_ids())
    and barber_id in (select app.own_barber_ids())
    and source in ('staff', 'walk_in') and status = 'confirmed'
    and credited_to is null and conversation_id is null
    and slot_offer_id is null and winback_message_id is null
  );
create policy own_audit_insert on app.audit_log for insert to authenticated
  with check (
    shop_id in (select app.member_shop_ids())
    and actor_type = 'staff' and actor_id = (select auth.uid())
  );

-- An owner manages every chair in their shop. A barber manages their own.
create function app.can_manage_barber(barber uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from app.barbers b
    where b.id = barber
      and (b.id in (select app.own_barber_ids()) or b.shop_id in (select app.owned_shop_ids()))
  )
$$;

-- Every booking change locks the barber first, so two can never interleave.
-- Always in the same order, so they cannot deadlock.
create function app.lock_barbers(wanted uuid[]) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from unnest(wanted) as w(id) where not app.can_manage_barber(w.id)) then
    return false;
  end if;
  perform 1 from app.barbers where id = any (wanted) order by id for update;
  return true;
end;
$$;

-- Answers: ok, not_found, not_started, not_open.
create function app.staff_set_booking_status(booking uuid, wanted app.booking_status, at_time timestamptz)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  b app.bookings;
begin
  select * into b from app.bookings where id = booking;
  if not found or not app.lock_barbers(array[b.barber_id]) then return 'not_found'; end if;
  select * into b from app.bookings where id = booking and barber_id = b.barber_id for update;
  if not found then return 'not_found'; end if;

  if b.status = wanted then return 'ok'; end if;
  if b.status = 'cancelled' then return 'not_open'; end if;
  if wanted = 'cancelled' and b.status <> 'confirmed' then return 'not_open'; end if;
  if wanted in ('completed', 'no_show') and b.starts_at > at_time then return 'not_started'; end if;

  update app.bookings set
    status = wanted,
    finished_at = case when wanted = 'completed' then least(at_time, b.ends_at) end,
    cancelled_at = case when wanted = 'cancelled' then at_time end,
    cancelled_by = case when wanted = 'cancelled' then 'staff'::app.actor_type end
  where id = booking;
  return 'ok';
end;
$$;

-- Answers: ok, not_found, not_open.
create function app.staff_move_booking(booking uuid, to_barber uuid, new_start timestamptz, new_end timestamptz)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  b app.bookings;
begin
  select * into b from app.bookings where id = booking;
  if not found or not app.lock_barbers(array[b.barber_id, to_barber]) then return 'not_found'; end if;
  select * into b from app.bookings where id = booking and barber_id = b.barber_id for update;
  if not found then return 'not_found'; end if;
  if b.status <> 'confirmed' then return 'not_open'; end if;
  -- The link to the barber includes the shop, so another shop's is refused.
  update app.bookings set barber_id = to_barber, starts_at = new_start, ends_at = new_end where id = booking;
  return 'ok';
end;
$$;

-- Finds or adds the client for a booking taken by staff. Barbers cannot read
-- clients, and the answer looks the same for a new and an existing one.
create function app.client_for_staff_booking(shop uuid, client_name text, client_email text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  found_id uuid;
begin
  if shop not in (select app.member_shop_ids()) then
    raise insufficient_privilege using message = 'not a member of this shop';
  end if;
  insert into app.clients (shop_id, name, email) values (shop, client_name, client_email)
  on conflict (shop_id, email) do nothing;
  select id into found_id from app.clients where shop_id = shop and email = client_email;
  return found_id;
end;
$$;

-- Which shop a booking link belongs to, before the server has chosen one.
create function app.shop_id_for_booking_link(wanted_hash text) returns uuid
language sql stable security definer set search_path = ''
as $$ select shop_id from app.booking_links where token_hash = wanted_hash and expires_at > now() $$;

revoke execute on all functions in schema app from public;
grant execute on function
  app.lock_barbers(uuid[]),
  app.staff_set_booking_status(uuid, app.booking_status, timestamptz),
  app.staff_move_booking(uuid, uuid, timestamptz, timestamptz),
  app.client_for_staff_booking(uuid, text, text)
  to authenticated;
grant execute on function app.shop_id_for_booking_link(text) to shop_visitor;
