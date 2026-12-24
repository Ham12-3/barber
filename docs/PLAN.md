# ChairFull: version 1 plan

Status: **approved**. Written 24 December 2026. All 7 phases are built. It has not been deployed: see [DEPLOY.md](DEPLOY.md). 34 live AI conversations passed on Claude Opus 5.6 on 24 December 2026, in one run, before phase 5 added the waitlist tool. They have not been run since.

## 1. Decisions already made

| Question | Decision |
|---|---|
| Diary | ChairFull is the shop's only diary. Barbers can add walk-ins and phone bookings quickly. |
| Shops | You set up each shop by hand. The database supports many shops from day one. |
| Waitlist offers | The slot is held for up to 3 people in turn, then returns to public sale. |
| First booking | No email code needed. Protected by rate limits and a cap of 3 upcoming bookings per email. |
| Marketing | Separate, unticked opt-in box. No tick means no win-back messages. |

## 2. How it fits together

- **One Next.js app** serves the public chat, the booking form, the barber day view and the owner dashboard.
- **One booking service** makes every booking change. The AI, the form, waitlist claims and staff screens all call it, so the rules live in one place.
- **Calendar interface:** the booking service talks to the diary through `CalendarPort`. Version 1 has one implementation, our own database. An outside calendar can be added later.
- **Outgoing messages** are saved in the same transaction as the booking change, then sent. If sending fails, the booking is safe and the message is retried.
- **AI:** Anthropic Messages API with our own tool loop. We run the loop because the server must check identity, limits and approvals on every tool call.

### Database access

Supabase's service key bypasses row level security, so the app will not use it for normal work.

| Who | Database role | What limits it |
|---|---|---|
| Owner or barber | `authenticated` | Their login and their shop membership |
| Public visitor and AI tools | `shop_visitor` | One shop, set by the server for each transaction |
| Scheduled jobs | `job_runner` | One shop at a time, only the tables it needs |

- None of these roles can bypass row level security.
- Tables live in a private `app` schema that Supabase's public data API does not expose.
- Barbers read their own bookings directly, limited by row level security. Bookings hold only a name, and barbers cannot open the client, conversation or message tables. (Changed in phase 1: the plan first used a special function, which was not needed.)

## 3. Database schema

Every table has `id`, `shop_id` and `created_at` unless noted. Foreign keys include `shop_id`, so a row can never point at another shop's data. Times are `timestamptz` in UTC. Prices are whole pence.

### Shop and staff

| Table | Main columns | Notes |
|---|---|---|
| `shops` | slug, name, address, timezone, cancel_cutoff_minutes, offer_minutes, overdue_multiplier, ai_cap_pence, chat_retention_days, booking_notice_minutes, booking_window_days | No `shop_id`; this is the shop |
| `shop_members` | user_id, role (owner or barber), barber_id | An owner can also be a barber |
| `barbers` | display_name, active, sort_order | Row is locked while a booking is made |
| `services` | name, description, duration_minutes, price_pence, active | |
| `barber_services` | barber_id, service_id, price_pence, duration_minutes | Last two are optional overrides |
| `working_hours` | barber_id, weekday, kind (work or break), start_time, end_time | Local London times, so clock changes work |
| `time_off` | barber_id, starts_at, ends_at, reason, group_id | A shop closure is one row per barber with a shared group |

### Clients and bookings

| Table | Main columns | Notes |
|---|---|---|
| `clients` | name, email, anonymised_at | Email is unique within a shop, ignoring case |
| `client_channels` | client_id, channel, address, provider_user_id, verified_at | WhatsApp numbers proved by a signed webhook, with Meta's own id for the person |
| `whatsapp_numbers` | shop_id, phone_number_id, display_number | Decides which shop a webhook is for. Owners can only read it |
| `bookings` | client_id, barber_id, service_id, starts_at, ends_at, status, price_pence, name_on_booking, source, credited_to, conversation_id, slot_offer_id, winback_message_id, finished_at, request_key, marketing_requested | Client is optional, for walk-ins |
| `busy_periods` | barber_id, during, kind, booking_id, slot_offer_id, time_off_id | **Double-booking guard**, see below |
| `booking_links` | booking_id, token_hash, by_email, expires_at | Opens one booking only. `by_email` means the link proves the address |

Booking statuses: `confirmed`, `completed`, `no_show`, `cancelled`.

**Double-booking guard.** Database triggers write a `busy_periods` row for every live booking, held offer and time off. A Postgres exclusion constraint then rejects any overlap for the same barber:

```sql
exclude using gist (barber_id with =, during with &&)
```

This also stops a booking landing on a held slot or on time off. Opening hours and breaks are checked in the same transaction, after locking the barber's row.

**Traceable results.** `credited_to` is `ai`, `waitlist`, `winback` or empty. A database check requires the matching conversation, offer or message to be present. Each booking has one credit, in this order: win-back, waitlist, AI.

### Conversations and identity

| Table | Main columns | Notes |
|---|---|---|
| `conversations` | channel, session_token_hash, client_id, verified_until, ai_paused, handover_reason, handover_at, turn_id, turn_until | Verification lasts 30 minutes |
| `messages` | conversation_id, author (client, ai, staff or system), content, tool_data | Deleted after 6 months; the conversation row stays for results |
| `booking_proposals` | conversation_id, action, details, shown_at, expires_at, used_at | Exact details the client must agree to |
| `verification_codes` | conversation_id, client_id, code_hash, expires_at, attempts, used_at | 10 minutes, single use, 5 attempts |

### Waitlist and win-back

| Table | Main columns | Notes |
|---|---|---|
| `waitlist_entries` | client_id, name, token_hash, service_id, barber_id, weekdays, earliest_time, latest_time, from_date, to_date, status | Barber is optional |
| `freed_slots` | barber_id, starts_at, ends_at, booking_id, done_at | Time given back by a cancelled or moved booking, still to be offered |
| `slot_offers` | waitlist_entry_id, barber_id, starts_at, ends_at, price_pence, token_hash, expires_at, round, status, freed_by_booking_id, freed_slot_id | One open offer per slot and per person |
| `winback_messages` | client_id, draft, final_text, status, approved_by, sent_at, link_token_hash | The 30-day limit is a database constraint as well as a check when sending |
| `consent_records` | client_id, purpose, granted, wording, source | Add-only history |
| `marketing_suppressions` | email_hash | Keeps an opt-out after a client is deleted |

### Operations

| Table | Main columns | Notes |
|---|---|---|
| `outbound_messages` | channel, kind, to_address, body, booking_id, slot_offer_id, waitlist_entry_id, send_after, status, attempts, dedupe_key | The dedupe key stops repeat sends. Client emails keep no text here |
| `webhook_events` | provider, event_id, received_at, processed_at | Unique, so repeats do nothing |
| `usage_records` | kind, model, units, cost_micros, currency, conversation_id | Millionths of a currency unit; rounded only on screen |
| `rate_limits` | key_hash, window_start, count | Counted separately for each shop |
| `audit_log` | actor_type, actor_id, action, target, details | No message text or codes |

## 4. How the risky parts work

**Booking by chat**
1. `create_booking` checks everything and saves a proposal. Nothing is booked.
2. The client sees the service, barber, date, time and price.
3. The client replies in a new message. Only then can the AI call `create_booking` again with that proposal.
4. The server rejects the call if no client message arrived after the proposal was shown, or if any detail has changed.
5. If the slot has gone, the tool returns the next 3 free times.

Moving and cancelling work the same way, and also need a verified client.

**Free times** (built in phase 2)
- Appointments start every 15 minutes from opening. The whole service must fit before closing and outside breaks, bookings, held offers and time off.
- By default clients can book from 1 hour ahead to 60 days ahead. The owner can change both.
- "Any barber" gives each time to whoever has the fewest bookings that day.
- Changing hours, prices or a barber never changes bookings already made. The owner is told how many fall outside new hours. Time off over a booking is refused, and the owner sees who is booked.

**Staff logins** (built in phase 2)
- The owner invites a barber by email. Supabase Auth sends invitations and password resets, not our messaging adapter, because it holds the one-time token.
- This needs Supabase's secret key on the server. It is used in one file, and its role has no access to the `app` schema, so it cannot read shop data.
- Links last an hour and work once. Opening one changes nothing until a password is saved.
- Owners cannot write to `shop_members`. Three database functions check ownership, so no owner can create another owner or take a login from another shop.
- When hosted, Supabase Auth sends login emails through Resend. Sign-ins and password resets pass on the visitor's IP address, so shops don't share one rate limit. Supabase accepts that only with the secret key, so this is the key's second use. Both are in `src/auth/admin.ts`.

**Bookings** (built in phase 3)
- Every booking locks the barber's row, checks everything again, then saves. If the time has gone, the client gets the next 3 free times.
- Pressing the button twice books once. If the price changed after the client saw it, nothing is booked until they agree to the new one.
- Online limits are 3 upcoming bookings per email, 6 attempts an hour per email and 20 an hour per network address. All give the same message. Someone could still learn that an email has 3 upcoming bookings by being refused, which is the price of having the cap.
- Using an existing client's email never changes that client's record. If the marketing box was ticked, the booking notes it as a request only. See "Chat" for when it becomes consent.
- After booking, the client sees a private page showing that booking. See "Emails and booking links" for changing it.
- Staff can book at short notice and any distance ahead, but inside working hours. Walk-ins start now and may be outside hours or in a break. Neither can overlap another booking or time off.
- Marking a booking done early, or as a no-show, frees the rest of its time. Both can be undone unless someone else has taken it. Cancelling cannot be undone.
- Barbers can add, move, mark and cancel bookings in their own chair only. They change bookings through database functions, never the table.
- The address limit depends on `x-forwarded-for`. Vercel sets it itself and drops whatever the visitor sent. Another host would need checking.

**Chat** (built in phase 4)
- The page greets first with fixed text saying it is an AI assistant. The exact booking details, and the "Yes" button, come from the database, not from the AI's words.
- What the client types reaches the AI inside a JSON value, next to facts only the server can write, such as whether they are verified.
- One reply at a time. A proposal counts as shown only when the reply holding it is saved, so agreeing always takes a later message. Proposals last 30 minutes.
- With the same barber, a moved booking keeps its price and length. Another barber's own price and length apply, and the client sees them first.
- The chat stays open to that browser for 7 days through a private cookie. Limits are 45 messages an hour per chat, and 90 an hour or 300 a day per network address.
- The web chat shows replies to tap: common questions when it opens, then the services, days, barbers or free times the last answer was about. The server works them out from the database, so they cost nothing and can't be made up. There are none while it waits for a name, email or code, or once a person has the chat. A tap sends an ordinary message.
- Handover comes from the AI or an "Ask for a person" button. The owner gets an email with a link and none of the client's words, at most 10 an hour. Replies show in the chat only, so for now the client has to keep the page or come back to it.
- Without an API key, or with the budget spent, `/s/[shopSlug]` goes to the booking form. Chats with a person carry on.
- `join_waitlist` was added in phase 5, once there were offers to send.
- The booking details in chat do not ask about marketing. A tick on the form stays a request even after a code is entered, because someone else may have ticked it. The booking email leads to a page where the address itself can say yes.
- The owner sets how late clients can move or cancel online, under Shop details. It starts at 2 hours.

**One-time codes** (built in phase 4)
- The reply is always "If that email matches a client, a code is on its way". The lookup and sending happen after the reply, so response time gives nothing away.
- The code goes into a separate form and never reaches the AI. It is not kept in `outbound_messages` either, because that would store it in plain text.
- Only the newest code works. Limits are 3 codes an hour per email, 5 per chat and 15 per network address. A right code lasts 30 minutes.

**Emails and booking links** (built in phase 5)
- A database trigger queues each confirmation, change, cancellation and reminder in the same transaction as the booking change. A new change drops anything not yet sent.
- The text is written at the moment of sending, from the booking as it is then. An email that is out of date by then is not sent. Failed sends are tried 8 times over about two hours.
- Reminders go 24 hours before. A booking made less than a day ahead gets only its confirmation.
- Emails never include the name typed on the form, because anyone could use it to send a stranger a message of their choice.
- `/b/[token]` can move or cancel that one booking until the shop's limit, 2 hours before by default. Opening it changes nothing. Each booking can be changed 10 times an hour.
- The page asks about marketing only when opened from the email, because that proves the address. It is a choice on a page rather than a request in the email, since asking for consent by email can itself count as marketing.
- Private links appear in web addresses, so Vercel's request logs hold them and anyone in the Vercel team could open one. Keep that team small.

**Cancellation filler** (built in phase 5)
- Clients join from the booking form or the chat, up to 3 places per email. They leave through an emailed link at `/waiting/[token]`. Owners see everyone waiting at `/waitlist`.
- A trigger notes the time freed by a cancelled or moved booking. Time freed in other ways, such as removing time off or extending hours, goes on public sale but is not offered.
- The longest wait goes first. Whoever gave up the slot, anyone already booked then, and anyone holding another offer are skipped.
- An offer keeps the price it was made at. Adding time off withdraws it.
- Offers go out between 08:00 and 21:00: 30 minutes long, 15 if the slot is under 24 hours away, 10 if under 4 hours, none under 1 hour.
- A cancellation outside those hours stays on public sale and is offered at 08:00 if still free.
- Claiming needs a button press. The claim checks the expiry time in the database, so a late job cannot let an expired claim through.

**Win-back** (built in phase 6)
- The usual gap is the median number of days between visits marked as done. Two services on one day are one visit.
- A past booking nobody has marked counts as "booked", so someone who may have just been in is never flagged.
- The owner sees overdue clients at `/clients`, including those who can't be emailed because they haven't said yes.
- Drafts are written only when the owner asks, which saves money. They use Claude Sonnet 5.6 (`AI_DRAFT_MODEL`), at half the price of the Opus 5.6 used for the chat, because an owner checks every one. The AI gets the shop, usual service, usual barber and weeks away, but never the client's name or email.
- A draft with digits, prices, links or words such as "free" or "discount" is thrown away for our standard wording. So is any failure, or a spent budget. The owner's own edits are not checked this way.
- All the rules are checked again as the message goes out. If the client has booked or opted out by then, it isn't sent. The database also refuses a second message within 30 days.
- "Not this time" hides a client for 30 days.
- The link goes to the booking form, not the chat. A booking is credited only if it is made through that link, within 30 days, by the same client, and the message hasn't already won one.
- `/unsubscribe/[token]` needs a button press, works from the next moment and never expires. Owners can turn marketing off for a client but never on.
- Win-back emails carry the one-click `List-Unsubscribe` header (RFC 8058). It posts to `/api/unsubscribe/[token]`, which gives the same answer for a real or made-up link.

**Real email** (built in phase 7)
- Resend, through plain web requests with no extra package. Each message has a key, so a retry within a day can't send twice.
- With a database on your own computer, everything goes to the development inbox. With a hosted one, the app won't start without real email settings and the database's certificate, or with any of the public example secrets.

**WhatsApp** (built in phase 7)
- Off unless all three Meta settings are present. Everything else works without it.
- Nothing in a webhook is read until its signature is checked against the exact bytes. Each message id is saved with the message, so a repeat does nothing, even at the same moment.
- Meta's id for the person says who they are, and the shop's own number says which shop. If a phone number passes to someone new, the old client's bookings and messages don't follow it.
- WhatsApp and website clients are never joined, even with the same name. So a booking made on the website can't be changed from WhatsApp; the assistant points to the link in the email.
- The assistant has its own tool list there, with no codes and no email address. Its fixed first line says it is an AI. Several quick messages are answered together.
- People can write while the assistant is still working. A "yes" counts only if it was sent after the message with the details had gone.
- One person can get 60 answers a day. After that the owner takes over, so nobody can use up the shop's month alone. STOP always works, but STOP and START are answered at most twice a day.
- If an answer fails, the scheduled job tries again and then hands over to the owner.
- Within 24 hours of the client's last message we send ordinary text. After that only the six approved templates in `src/core/whatsapp.ts`, and the owner can't reply until the client writes again.
- STOP ends every message we start, reminders included, and takes them off the waitlist. START undoes it, unless it was sent before the latest STOP and arrived late. They can still ask us things.
- Meta can't recognise a repeat, so a message that may have gone is never sent again. It shows as not delivered.
- Each message sets aside Meta's price before it goes, and is corrected when Meta reports the real one. The limit is £20 a month per shop. The assistant stops at 90% of it, so reminders and the owner's replies still go.
- Win-back messages stay email only.
- Exporting or deleting a client never touches someone else's WhatsApp chat, even one that mentions their email.
- A message that doesn't include Meta's id for the person is left out and logged, because a number alone may have changed hands.

**Security headers** (built in phase 7)
- A content security policy, no framing, HTTPS only, and private links are never passed to other sites. Scripts written into the page are allowed, because Next.js needs them; blocking them would mean building every page on each visit.

**Results and costs** (built in phase 6)
- `/results` shows a month at a time. A booking belongs to the month of its appointment. Its value counts only once it is marked done; bookings to come are shown apart, and missed or cancelled ones are not counted.
- Every number opens into the bookings behind it.
- AI cost is shown in dollars, as billed, beside the limit in pounds.

**A client's data** (built in phase 6)
- The owner can download everything held about a client as a file, or delete it. Both are noted in the audit log.
- Deleting is refused while a booking is upcoming. It removes the name, email, chats, waitlist places and messages. Past bookings stay with no name, so the diary and results still add up.
- If they had opted out, a keyed hash of the email is kept, so booking again with the box ticked can't sign them back up.

**Spending cap** (built in phase 4)
- Before each AI call, the server reserves the most that call could cost. If the cap would be passed, the client sees the booking form instead.
- Default cap: £30 per shop per calendar month. Claude is billed in dollars, and $1 is counted as £1, which errs on the side of stopping early.
- If a call is cut off and may still be billed, the full reserved amount is kept.

## 5. Folder structure

```
src/
  app/
    s/[shopSlug]/          public chat (with its own chat/ route), booking form
    b/[token]/             manage a booking
    offer/[token]/         claim a waitlist offer
    waiting/[token]/       leave the waitlist
    unsubscribe/[token]/
    (staff)/today/         barber day view
    (staff)/inbox/         chats that need a person
    (staff)/waitlist/      who is waiting and what is on offer
    (staff)/dashboard/     the owner's diary
    (staff)/clients/       overdue clients, win-back, export and deletion
    (staff)/results/       the month's results and costs
    dev/inbox/             fake messages, disabled in production
    api/jobs/tick/  api/webhooks/whatsapp/  api/unsubscribe/[token]/
  core/                    plain logic, no database or network
    availability/  time/  money/  winback/  waitlist/
  services/                bookings, clients, waitlist, winback, reporting
  calendar/                CalendarPort and our own implementation
  ai/                      tool loop, system prompt, tools
  messaging/               adapter interface; fake, email, whatsapp
  db/                      connection, roles, generated types
  components/
scripts/                   add a shop, connect WhatsApp, send templates
supabase/
  migrations/  seed/
tests/
  unit/  integration/  e2e/  conversations/
docs/
CLAUDE.md
```

## 6. Technology choices

| Need | Choice | Why |
|---|---|---|
| Local database | Supabase CLI with Docker | Free, and tests run against real Postgres |
| Database queries | `postgres` driver with plain SQL | Lets us set the role and shop per transaction. No ORM. |
| Login | Supabase Auth, email and password, by invitation | |
| Scheduled jobs | Vercel Cron, once a minute, calling `/api/jobs/tick` | See below |
| Email | Resend | Free tier covers the pilot |
| Rate limits | A Postgres table | Avoids adding Redis |
| AI model | Start on Claude Opus 5.6, set by environment variable | See section 8 |

**Scheduled jobs.** The same work also runs straight after each change, so nobody waits for the next minute. One route handles expired offers, reminders, message retries and data clean-up. Vercel Pro includes per-minute cron jobs, with only normal function usage charged. Vercel now calls Cron Jobs a legacy feature that will move to its Schedules product, which is in beta. Because our work sits behind one web address, switching to Schedules or Supabase Cron is a small change.

## 7. Phases

| Phase | Added or moved from the brief |
|---|---|
| 1. Setup, schema, security, login, seed data | Shop-separation tests from the start |
| 2. Shop settings and availability | Both clock changes tested |
| 3. Booking logic, form, barber day view | Consent box, walk-ins and form rate limits. Confirmation is on screen only until phase 5 |
| 4. AI receptionist, codes, handover | Chat rate limits and AI spending cap moved here, plus an email to the owner on handover |
| 5. Emails, waitlist, filler | Manage-booking links, the `join_waitlist` tool |
| 6. Win-back and dashboard | Client data export and deletion |
| 7. Real email, WhatsApp, review, launch | Email launches first; WhatsApp can follow |

**Testing.** Rules, races and security run on every change without calling the AI. The 25+ live AI conversations run on demand, because they cost money and vary slightly each time. Each is judged on what ended up in the database, not on the AI's wording.

## 8. Expected monthly running costs

Development costs nothing apart from AI usage. Prices are in US dollars, before any VAT, checked on 24 December 2026.

### Fixed, once live

| Service | Cost | Notes |
|---|---|---|
| Vercel Pro | $20 | Needed for commercial use. Includes one developer and $20 of usage |
| Supabase Pro | $25 | Includes daily backups kept for 7 days. Free projects pause after a week without use |
| Resend | $0, then $20 | Free: 3,000 emails a month and **100 a day** |
| **Total** | **$45 to $65** | Shared across all shops |

The 100-a-day limit is the one to watch. A 3-barber shop with 30 bookings a day sends about 60 confirmations and reminders before any codes, changes or offers. One shop should fit on most days. A second shop will need the $20 plan.

### AI, per shop

My estimate assumes 300 conversations a month. Each has about 12 AI calls, 66,000 cached input tokens, 9,500 new input tokens and 2,500 output tokens. Real use could be half or double this, so phase 4 will measure it.

| Model | Per conversation | 300 a month |
|---|---|---|
| Claude Opus 5.6 | about $0.11 | about $33 |
| Claude Sonnet 5.6 | about $0.06 | about $17 |
| Claude Haiku 5.5 | under $0.01 | about $1 |

Plan: build on Opus 5.6, then run the same conversation tests on the two cheaper models. Opus passed 34 of 34 on 24 December 2026, but that run's cost was not recorded, so the figures above are still estimates. Later runs save it in `.live-ai`. You then choose using pass rates and measured cost. A full live test run on Opus should cost about $3.

### WhatsApp, per shop

| Message | UK price |
|---|---|
| First 1,000 replies a month | Free |
| Further replies, confirmations and reminders | £0.0159 each |
| Marketing, if Meta classes the waitlist offer that way | £0.0458 each |

Example: 1,600 replies and 400 confirmations or reminders cost about £16. These come from Meta's own rate card for 1 October 2026. Numbers outside the UK are counted at the dearest rate on it, £0.0397.

## 9. Main risks

| Risk | What we do | What remains |
|---|---|---|
| Two people get the same slot | Database constraint plus tests that race real requests | Very low |
| One shop sees another's data | Row level security, no bypass role, shop-linked foreign keys, tests | Low |
| AI is tricked or makes things up | It has no direct database access; the server checks every action | It may still word something badly |
| Fake bookings | Rate limits, email cap, staff can cancel | A determined person could still cause nuisance |
| Emails read too late for short offers | Short expiry, 3 people at most, then public sale | Late gaps will often stay empty until WhatsApp |
| Few clients tick the marketing box | Clear wording at booking | Win-back results may start small |
| Handover missed by a busy shop | Email to the owner; client can still use the form | Depends on the owner replying |
| Meta delays or changes its rules | Email launches alone | WhatsApp date is outside our control. Meta's terms bar products that are mainly an AI assistant, and Meta alone decides what counts |
| Personal data | Minimal fields, export, deletion, 6-month chat limit | You need a privacy notice and data agreements before launch |

## 10. What I need from you

- **Before launch:** Claude Opus 5.6 needs Anthropic to keep chats for 30 days, so the privacy notice must say so.
- **On hold (24 December 2026):** paid hosting costs too much for now, so ChairFull runs locally. Only the AI chat costs anything. A free online demo is possible but not built; see [DEPLOY.md](DEPLOY.md#a-free-demo).
- **To deploy for real clients:** Vercel Pro, Supabase Pro and Resend, a domain name and, for WhatsApp, a Meta business account and phone number. [DEPLOY.md](DEPLOY.md) has every step.

I will ask before adding any paid service or major dependency not listed here.

## Sources

- [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- [Vercel pricing](https://vercel.com/pricing), [terms](https://vercel.com/legal/terms), [cron limits](https://vercel.com/docs/cron-jobs/usage-and-pricing), [Schedules limits](https://vercel.com/docs/schedules/limits)
- [Supabase pricing](https://supabase.com/pricing), [project pausing](https://supabase.com/docs/guides/platform/free-project-pausing)
- [Resend pricing](https://resend.com/pricing)
- [Meta WhatsApp pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing.md), [Meta's terms](https://www.facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform)
