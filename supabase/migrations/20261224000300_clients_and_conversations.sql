-- Clients, chat conversations and one-time codes.

create table app.clients (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  -- Always stored trimmed and in lower case. Empty after anonymising.
  email text check (email = lower(btrim(email)) and email like '%_@_%' and length(email) <= 254),
  anonymised_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shop_id, id),
  unique (shop_id, email),
  check (anonymised_at is null or email is null)
);

-- Verified WhatsApp numbers, used from phase 7.
create table app.client_channels (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  client_id uuid not null,
  channel app.delivery_channel not null,
  address text not null,
  verified_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  unique (shop_id, channel, address),
  foreign key (shop_id, client_id) references app.clients (shop_id, id)
);
create index on app.client_channels (shop_id, client_id);

create table app.conversations (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  channel app.channel not null default 'web',
  session_token_hash text not null unique,
  -- Set only by the server, after a correct code or a verified webhook.
  client_id uuid,
  verified_until timestamptz,
  ai_paused boolean not null default false,
  handover_reason text,
  handover_at timestamptz,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, client_id) references app.clients (shop_id, id),
  check (verified_until is null or client_id is not null),
  -- A conversation handed to a person must have the AI switched off.
  check (handover_at is null or ai_paused)
);
create index on app.conversations (shop_id, last_message_at desc);
create index on app.conversations (shop_id, client_id);

create table app.messages (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  conversation_id uuid not null,
  position bigint generated always as identity,
  author app.message_author not null,
  staff_user_id uuid references auth.users (id) on delete set null,
  content text not null default '',
  tool_data jsonb,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, conversation_id) references app.conversations (shop_id, id)
);
create index on app.messages (conversation_id, position);
create index on app.messages (shop_id, created_at);

create table app.verification_codes (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references app.shops (id) on delete cascade,
  conversation_id uuid not null,
  client_id uuid not null,
  code_hash text not null,
  attempts smallint not null default 0 check (attempts between 0 and 5),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, conversation_id) references app.conversations (shop_id, id),
  foreign key (shop_id, client_id) references app.clients (shop_id, id),
  check (expires_at <= created_at + interval '10 minutes')
);
create index on app.verification_codes (conversation_id, created_at desc);
create index on app.verification_codes (shop_id, client_id);

create trigger touch before update on app.clients for each row execute function app.touch_updated_at();
