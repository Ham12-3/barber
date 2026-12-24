-- Fixes from the security review of the WhatsApp work.

-- When they last sent STOP, by Meta's clock, so an old START can't undo it.
alter table app.conversations add column last_stop_at timestamptz;

-- Chats that are this client's: verified as them, led to their booking, or, on
-- the website, mention their email. A WhatsApp chat always belongs to whoever
-- wrote it, even if they mention someone else.
create or replace function app.client_conversation_ids(who uuid) returns setof uuid
language sql stable set search_path = ''
as $$
  select c.id from app.conversations c join app.clients p on p.id = who and p.shop_id = c.shop_id
  where c.client_id = who
    or exists (select 1 from app.bookings b where b.conversation_id = c.id and b.client_id = who)
    or (c.channel = 'web' and p.email is not null and exists (
      select 1 from app.messages m
      where m.conversation_id = c.id
        and strpos(lower(m.content || coalesce(m.tool_data::text, '')), p.email) > 0))
$$;

-- On WhatsApp a proposal counts as shown once the message holding it has gone.
grant update (shown_at) on app.booking_proposals to job_runner;

revoke execute on all functions in schema app from public;
