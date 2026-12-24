# ChairFull

An AI front desk for UK barber shops. See the [plan](docs/PLAN.md) for the design and [CLAUDE.md](CLAUDE.md) for the rules and commands.

**Built (phases 1 to 7):** the AI receptionist on the web and WhatsApp, one-time codes, handover to the owner's inbox, online booking, booking emails with a link to move or cancel, the waitlist, offering cancelled times to it, the barber's day view, walk-ins and phone bookings, win-back messages, monthly results and costs, downloading or deleting a client's data, staff login and invitations, and shop settings.

It has only run on a developer's computer so far. [Putting ChairFull live](docs/DEPLOY.md) has the steps for hosting it.

Clients of the sample shop chat and book at <http://localhost:3000/s/northgate-barbers>.

## Run it on your computer

You need Node 24 or later, pnpm, and Docker running.

```bash
pnpm install
cp .env.example .env.local
pnpm db:start
pnpm exec supabase status
```

The last command shows a **Secret** key. Copy it to the `SUPABASE_SECRET_KEY` line of `.env.local`. It's the same on every computer and only works locally, but GitHub refuses files that contain it. Then:

```bash
pnpm db:reset
pnpm dev
```

Then open <http://localhost:3000>.

`pnpm db:reset` erases the local database and fills it with a made-up shop. Run it again on a later day to get bookings for that day.

### Turn on the AI

Without an API key, clients get the booking form. To get the chat, put a key from the [Claude Console](https://platform.claude.com) on the `ANTHROPIC_API_KEY` line of `.env.local`, then restart `pnpm dev`. Chats are charged to that key, up to £30 a month for each shop. `AI_MODEL` picks the model for the chat, and `AI_DRAFT_MODEL` the one that writes win-back messages.

### Read the messages

On your computer, emails, WhatsApp messages and one-time codes are not really sent. Read them at <http://localhost:3000/dev/inbox>, which only exists under `pnpm dev`.

Reminders and waitlist offers are sent by a scheduled job. Under `pnpm dev` the app runs it every 15 seconds. When hosted, Vercel Cron calls `/api/jobs/tick` every minute with `CRON_SECRET`. If your `.env.local` is older than this setting, copy the `CRON_SECRET` line from `.env.example`.

### Try WhatsApp

This sends the running app a pretend message, signed the way Meta signs them. The answer appears in the development inbox. If your `.env.local` is older than this setting, copy the three `WHATSAPP` lines from `.env.example`.

```bash
pnpm whatsapp:pretend "Hi, any space for a haircut tomorrow?"
```

### Sample logins

| Email | Sees |
|---|---|
| `owner@example.com` | Every barber's bookings today, the inbox, clients, results and settings |
| `marcus@example.com`, `yusuf@example.com`, `dani@example.com` | Only their own bookings today |

They share one password: `SEED_STAFF_PASSWORD` in `.env.local`. Resetting the database replaces these logins, so sign in again afterwards.

Invitations and password resets are not really sent. Read them at <http://127.0.0.1:54324>.

## Checks

```bash
pnpm check
pnpm exec playwright install chromium
pnpm test:e2e
```

`pnpm check` runs type checks, linting, unit tests and database tests. The second command downloads the test browser and is only needed once. The browser tests use a stand-in for the AI, so they are free.

`pnpm test:conversations` holds 36 conversations with the real AI. It needs a key and costs a few dollars each time. What was said, and the cost, is saved in `.live-ai`, which git ignores.
