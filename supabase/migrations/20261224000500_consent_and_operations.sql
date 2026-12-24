-- Marketing consent, outgoing messages, usage, limits and the audit log.

-- Add-only history. The newest row for a client and purpose is what counts.
create table app.consent_records (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  client_id uuid not null,
  position bigint generated always as identity,
  purpose app.consent_purpose not null,
  granted boolean not null,
  wording text not null, -- the exact text the client saw
  source text not null,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, client_id) references app.clients (shop_id, id)
);
create index on app.consent_records (client_id, purpose, position desc);

-- Keeps an opt-out working after a client's details have been deleted.
create table app.marketing_suppressions (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  email_hash text not null,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  unique (shop_id, email_hash)
);

create table app.outbound_messages (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  channel app.delivery_channel not null default 'email',
  kind text not null,
  client_id uuid,
  booking_id uuid,
  to_address text not null,
  subject text not null default '',
  body text not null,
  status app.delivery_status not null default 'queued',
  send_after timestamptz not null default now(),
  attempts smallint not null default 0,
  sent_at timestamptz,
  provider_message_id text,
  -- The same event always produces the same key, so it cannot be sent twice.
  dedupe_key text not null,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  unique (shop_id, dedupe_key),
  foreign key (shop_id, client_id) references app.clients (shop_id, id),
  foreign key (shop_id, booking_id) references app.bookings (shop_id, id)
);
create index on app.outbound_messages (status, send_after);

-- shop_id is empty until the webhook has been matched to a shop.
create table app.webhook_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid references app.shops (id) on delete cascade,
  provider text not null,
  event_id text not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, event_id)
);

create table app.usage_records (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  kind app.usage_kind not null,
  model text,
  units jsonb not null default '{}',
  -- Millionths of one dollar or pound: a single AI reply costs under a penny.
  cost_micros bigint not null check (cost_micros >= 0),
  currency text not null check (currency in ('USD', 'GBP')),
  -- True while an AI call is running and its real cost is not yet known.
  is_reservation boolean not null default false,
  conversation_id uuid,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, conversation_id) references app.conversations (shop_id, id)
);
create index on app.usage_records (shop_id, created_at);

create table app.rate_limits (
  shop_id uuid not null references app.shops (id) on delete cascade,
  key_hash text not null,
  window_start timestamptz not null,
  count integer not null default 1 check (count > 0),
  primary key (shop_id, key_hash, window_start)
);

-- Add-only. Never holds message text, codes or contact details.
create table app.audit_log (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  actor_type app.actor_type not null,
  actor_id uuid,
  action text not null,
  target_type text,
  target_id uuid,
  details jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (shop_id, id)
);
create index on app.audit_log (shop_id, created_at desc);
