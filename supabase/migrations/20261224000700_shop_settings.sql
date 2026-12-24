-- Booking window settings, and staff logins managed by the owner.

alter table app.shops
  -- How soon before a free time a client may still book it.
  add column booking_notice_minutes integer not null default 60
    check (booking_notice_minutes between 0 and 10080),
  -- How many days ahead clients can book.
  add column booking_window_days integer not null default 60
    check (booking_window_days between 1 and 365);

-- Owners cannot write to shop_members directly, so they can never make another
-- owner or point a login at someone else's shop. These functions are the only
-- way in, and each one checks that the caller owns the barber's shop.

create function app.owned_barber_shop(barber uuid) returns uuid
language sql stable security definer set search_path = ''
as $$
  select shop_id from app.barbers
  where id = barber and shop_id in (select app.owned_shop_ids())
$$;

-- Each barber's login, for the owner's own shops only.
create function app.barber_logins()
returns table (barber_id uuid, email text, accepted boolean)
language sql stable security definer set search_path = ''
as $$
  select m.barber_id, u.email::text, u.email_confirmed_at is not null
  from app.shop_members m
  join auth.users u on u.id = m.user_id
  where m.role = 'barber' and m.shop_id in (select app.owned_shop_ids())
$$;

-- Ties a login to a barber. False if the login or the barber is already taken.
create function app.add_barber_login(barber uuid, login uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  shop uuid := app.owned_barber_shop(barber);
begin
  if shop is null then
    raise insufficient_privilege using message = 'not the owner of this barber';
  end if;
  -- One lock per login, so two shops cannot both claim it at once.
  perform pg_advisory_xact_lock(hashtextextended(login::text, 0));
  if exists (select 1 from app.shop_members where user_id = login) then
    return exists (select 1 from app.shop_members where user_id = login and barber_id = barber);
  end if;
  insert into app.shop_members (shop_id, user_id, role, barber_id)
  values (shop, login, 'barber', barber)
  on conflict do nothing;
  return found;
end;
$$;

-- Ends a barber's access at once and returns the login that was removed.
create function app.remove_barber_login(barber uuid) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  removed uuid;
begin
  if app.owned_barber_shop(barber) is null then
    raise insufficient_privilege using message = 'not the owner of this barber';
  end if;
  delete from app.shop_members where barber_id = barber and role = 'barber'
  returning user_id into removed;
  return removed;
end;
$$;

revoke execute on all functions in schema app from public;
grant execute on function
  app.barber_logins(), app.add_barber_login(uuid, uuid), app.remove_barber_login(uuid)
  to authenticated;
