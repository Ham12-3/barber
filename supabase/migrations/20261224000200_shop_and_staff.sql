-- Shops, staff, services and opening hours.
--
-- Every shop-owned table has "unique (shop_id, id)" so other tables can point
-- at it with a foreign key that includes shop_id. That makes a link between two
-- different shops impossible.

create table app.shops (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 60),
  name text not null check (length(name) between 1 and 120),
  address text not null default '',
  timezone text not null default 'Europe/London',
  cancel_cutoff_minutes integer not null default 120 check (cancel_cutoff_minutes >= 0),
  offer_minutes integer not null default 30 check (offer_minutes between 5 and 240),
  overdue_multiplier numeric(4, 2) not null default 1.50 check (overdue_multiplier between 1 and 5),
  ai_cap_pence integer not null default 3000 check (ai_cap_pence >= 0),
  chat_retention_days integer not null default 180 check (chat_retention_days between 1 and 730),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table app.barbers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  display_name text not null check (length(display_name) between 1 and 80),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shop_id, id)
);

create table app.shop_members (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role app.member_role not null,
  barber_id uuid,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  unique (shop_id, user_id),
  unique (shop_id, barber_id),
  foreign key (shop_id, barber_id) references app.barbers (shop_id, id),
  -- An owner may also cut hair. A barber login must point at a barber.
  check (role = 'owner' or barber_id is not null)
);
create index on app.shop_members (user_id);

create table app.services (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  description text not null default '',
  duration_minutes integer not null check (duration_minutes between 5 and 480),
  price_pence integer not null check (price_pence >= 0),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shop_id, id)
);

create table app.barber_services (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  barber_id uuid not null,
  service_id uuid not null,
  -- Empty means "same as the service".
  price_pence integer check (price_pence >= 0),
  duration_minutes integer check (duration_minutes between 5 and 480),
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  unique (barber_id, service_id),
  foreign key (shop_id, barber_id) references app.barbers (shop_id, id),
  foreign key (shop_id, service_id) references app.services (shop_id, id)
);
create index on app.barber_services (shop_id, service_id);

-- Times are local to the shop, so 09:00 stays 09:00 when the clocks change.
create table app.working_hours (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  barber_id uuid not null,
  weekday smallint not null check (weekday between 1 and 7), -- 1 is Monday
  kind app.hours_kind not null,
  start_time time not null,
  end_time time not null,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, barber_id) references app.barbers (shop_id, id),
  check (end_time > start_time),
  constraint working_hours_no_overlap exclude using gist (
    barber_id with =,
    weekday with =,
    kind with =,
    int4range(
      (extract(epoch from start_time) / 60)::integer,
      (extract(epoch from end_time) / 60)::integer
    ) with &&
  )
);

create table app.time_off (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  barber_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text not null default '',
  -- A shop closure is one row per barber sharing the same group.
  group_id uuid,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, barber_id) references app.barbers (shop_id, id),
  check (ends_at > starts_at)
);
create index on app.time_off (barber_id, starts_at);

create trigger touch before update on app.shops for each row execute function app.touch_updated_at();
create trigger touch before update on app.barbers for each row execute function app.touch_updated_at();
create trigger touch before update on app.services for each row execute function app.touch_updated_at();
