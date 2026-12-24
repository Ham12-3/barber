-- Waitlist, win-back, bookings and the double-booking guard.

create table app.waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  client_id uuid not null,
  service_id uuid not null,
  barber_id uuid, -- empty means any barber
  weekdays smallint[] not null
    check (cardinality(weekdays) > 0 and weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  earliest_time time not null,
  latest_time time not null,
  from_date date not null,
  to_date date not null,
  status app.waitlist_status not null default 'waiting',
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, client_id) references app.clients (shop_id, id),
  foreign key (shop_id, service_id) references app.services (shop_id, id),
  foreign key (shop_id, barber_id) references app.barbers (shop_id, id),
  check (latest_time > earliest_time),
  check (to_date >= from_date)
);
create index on app.waitlist_entries (shop_id, status, created_at);
create index on app.waitlist_entries (shop_id, client_id);

create table app.slot_offers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  waitlist_entry_id uuid not null,
  barber_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  token_hash text not null unique,
  round smallint not null default 1 check (round between 1 and 3),
  status app.offer_status not null default 'open',
  expires_at timestamptz not null,
  freed_by_booking_id uuid,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, waitlist_entry_id) references app.waitlist_entries (shop_id, id),
  foreign key (shop_id, barber_id) references app.barbers (shop_id, id),
  check (ends_at > starts_at),
  check (expires_at <= starts_at)
);
create unique index slot_offers_one_open_per_entry on app.slot_offers (waitlist_entry_id) where status = 'open';
create index on app.slot_offers (status, expires_at);

create table app.winback_messages (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  client_id uuid not null,
  draft text not null,
  final_text text,
  status app.winback_status not null default 'draft',
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  sent_at timestamptz,
  -- Set by a trigger to 30 days after sending.
  quiet_until timestamptz,
  link_token_hash text unique,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, client_id) references app.clients (shop_id, id),
  check (status not in ('approved', 'sent') or approved_at is not null),
  check (status <> 'sent' or (sent_at is not null and final_text is not null)),
  check ((sent_at is null) = (quiet_until is null)),
  -- At most one win-back message per client every 30 days.
  constraint winback_messages_one_per_30_days exclude using gist (
    client_id with =,
    tstzrange(sent_at, quiet_until) with &&
  ) where (sent_at is not null)
);
create index on app.winback_messages (shop_id, status);

create function app.set_winback_quiet_period() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.quiet_until := new.sent_at + interval '30 days';
  return new;
end;
$$;
create trigger set_quiet_period before insert or update on app.winback_messages
  for each row execute function app.set_winback_quiet_period();

create table app.bookings (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  client_id uuid, -- empty for a walk-in
  barber_id uuid not null,
  service_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status app.booking_status not null default 'confirmed',
  -- Fixed when the booking is made, so later price changes do not rewrite it.
  price_pence integer not null check (price_pence >= 0),
  name_on_booking text not null check (length(name_on_booking) between 1 and 120),
  source app.booking_source not null,
  credited_to app.booking_credit,
  conversation_id uuid,
  slot_offer_id uuid unique,
  winback_message_id uuid,
  cancelled_at timestamptz,
  cancelled_by app.actor_type,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, client_id) references app.clients (shop_id, id),
  foreign key (shop_id, barber_id) references app.barbers (shop_id, id),
  foreign key (shop_id, service_id) references app.services (shop_id, id),
  foreign key (shop_id, conversation_id) references app.conversations (shop_id, id),
  foreign key (shop_id, slot_offer_id) references app.slot_offers (shop_id, id),
  foreign key (shop_id, winback_message_id) references app.winback_messages (shop_id, id),
  check (ends_at > starts_at),
  check ((status = 'cancelled') = (cancelled_at is not null)),
  -- A result may only be claimed when it can be traced to its cause.
  constraint bookings_credit_is_traceable check (
    case credited_to
      when 'ai' then conversation_id is not null
      when 'waitlist' then slot_offer_id is not null
      when 'winback' then winback_message_id is not null
      else true
    end
  )
);
create index on app.bookings (shop_id, starts_at);
create index on app.bookings (barber_id, starts_at);
create index on app.bookings (client_id, starts_at);

alter table app.slot_offers
  add foreign key (shop_id, freed_by_booking_id) references app.bookings (shop_id, id);

create table app.booking_links (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  booking_id uuid not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, booking_id) references app.bookings (shop_id, id)
);
create index on app.booking_links (shop_id, booking_id);

-- What the client was shown. The server books only what is written here.
create table app.booking_proposals (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  conversation_id uuid not null,
  action app.proposal_action not null,
  booking_id uuid,
  details jsonb not null,
  shown_at timestamptz,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, conversation_id) references app.conversations (shop_id, id),
  foreign key (shop_id, booking_id) references app.bookings (shop_id, id),
  check (action = 'book' or booking_id is not null)
);
create index on app.booking_proposals (conversation_id, created_at desc);

-- The double-booking guard.
--
-- Triggers below copy every live booking, open offer and time off into this
-- table. The two constraints then make Postgres itself refuse a clash, however
-- the rows were written and however many requests arrive at once.
create table app.busy_periods (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  barber_id uuid not null,
  during tstzrange not null check (not isempty(during)),
  kind app.busy_kind not null,
  booking_id uuid unique,
  slot_offer_id uuid unique,
  time_off_id uuid unique,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, barber_id) references app.barbers (shop_id, id),
  foreign key (shop_id, booking_id) references app.bookings (shop_id, id) on delete cascade,
  foreign key (shop_id, slot_offer_id) references app.slot_offers (shop_id, id) on delete cascade,
  foreign key (shop_id, time_off_id) references app.time_off (shop_id, id) on delete cascade,
  check (
    num_nonnulls(booking_id, slot_offer_id, time_off_id) = 1
    and (kind = 'booking') = (booking_id is not null)
    and (kind = 'offer') = (slot_offer_id is not null)
  ),
  -- No two appointments (booked or held) may overlap for one barber.
  constraint busy_periods_no_double_booking exclude using gist (
    barber_id with =,
    during with &&
  ) where (kind <> 'time_off'),
  -- No appointment may overlap time off. Two spells of time off may overlap,
  -- for example a holiday that includes a day the whole shop is shut.
  constraint busy_periods_not_during_time_off exclude using gist (
    barber_id with =,
    during with &&,
    ((kind = 'time_off')::integer) with <>
  )
);

create function app.sync_booking_busy_period() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'cancelled' then
    delete from app.busy_periods where booking_id = new.id;
  else
    insert into app.busy_periods (shop_id, barber_id, during, kind, booking_id)
    values (new.shop_id, new.barber_id, tstzrange(new.starts_at, new.ends_at), 'booking', new.id)
    on conflict (booking_id) do update
      set barber_id = excluded.barber_id, during = excluded.during;
  end if;
  return null;
end;
$$;
create trigger sync_busy_period
  after insert or update of barber_id, starts_at, ends_at, status on app.bookings
  for each row execute function app.sync_booking_busy_period();

create function app.sync_offer_busy_period() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status <> 'open' then
    delete from app.busy_periods where slot_offer_id = new.id;
  else
    insert into app.busy_periods (shop_id, barber_id, during, kind, slot_offer_id)
    values (new.shop_id, new.barber_id, tstzrange(new.starts_at, new.ends_at), 'offer', new.id)
    on conflict (slot_offer_id) do update
      set barber_id = excluded.barber_id, during = excluded.during;
  end if;
  return null;
end;
$$;
create trigger sync_busy_period
  after insert or update of barber_id, starts_at, ends_at, status on app.slot_offers
  for each row execute function app.sync_offer_busy_period();

create function app.sync_time_off_busy_period() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into app.busy_periods (shop_id, barber_id, during, kind, time_off_id)
  values (new.shop_id, new.barber_id, tstzrange(new.starts_at, new.ends_at), 'time_off', new.id)
  on conflict (time_off_id) do update
    set barber_id = excluded.barber_id, during = excluded.during;
  return null;
end;
$$;
create trigger sync_busy_period
  after insert or update of barber_id, starts_at, ends_at on app.time_off
  for each row execute function app.sync_time_off_busy_period();

create trigger touch before update on app.bookings for each row execute function app.touch_updated_at();
