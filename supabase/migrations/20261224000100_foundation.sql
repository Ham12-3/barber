-- Private schema, database roles and shared types.
--
-- Everything lives in "app", which Supabase's public data API does not expose.
-- The server connects as "app_login", which can do nothing by itself. For each
-- transaction it switches to one of three roles, none of which can bypass row
-- level security:
--   authenticated  a signed-in owner or barber
--   shop_visitor   a public visitor or an AI tool, limited to one shop
--   job_runner     a scheduled job, limited to one shop at a time

create extension if not exists btree_gist with schema extensions;

create schema app;
revoke all on schema app from public;

create role shop_visitor nologin noinherit nobypassrls;
create role job_runner nologin noinherit nobypassrls;

-- Created without a password, so it cannot be used until one is set.
-- Local: supabase/seed.sql. Production: set by hand at deployment.
create role app_login nologin noinherit nobypassrls;

grant authenticated, shop_visitor, job_runner to app_login;
grant usage on schema app to authenticated, shop_visitor, job_runner;

create type app.member_role as enum ('owner', 'barber');
create type app.hours_kind as enum ('work', 'break');
create type app.booking_status as enum ('confirmed', 'completed', 'no_show', 'cancelled');
create type app.booking_source as enum ('ai', 'form', 'staff', 'walk_in', 'waitlist');
create type app.booking_credit as enum ('ai', 'waitlist', 'winback');
create type app.actor_type as enum ('client', 'staff', 'ai', 'system');
create type app.busy_kind as enum ('booking', 'offer', 'time_off');
create type app.channel as enum ('web', 'whatsapp');
create type app.message_author as enum ('client', 'ai', 'staff', 'system');
create type app.proposal_action as enum ('book', 'move', 'cancel');
create type app.waitlist_status as enum ('waiting', 'fulfilled', 'left', 'expired');
create type app.offer_status as enum ('open', 'claimed', 'expired', 'declined', 'withdrawn');
create type app.winback_status as enum ('draft', 'approved', 'sent', 'dismissed', 'failed');
create type app.consent_purpose as enum ('marketing_email', 'marketing_whatsapp');
create type app.delivery_channel as enum ('email', 'whatsapp');
create type app.delivery_status as enum ('queued', 'sending', 'sent', 'failed', 'cancelled');
create type app.usage_kind as enum ('ai', 'email', 'whatsapp');

create function app.touch_updated_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
