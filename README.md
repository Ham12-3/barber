# ChairFull

An AI front desk for UK barber shops. See the [plan](docs/PLAN.md) for the design and [CLAUDE.md](CLAUDE.md) for the rules and commands.

**Working so far (phases 1 to 3):** online booking, the barber's day view, walk-ins and phone bookings, staff login and invitations, and shop settings. There is no AI yet, and no emails are sent to clients.

Clients of the sample shop book at <http://localhost:3000/s/northgate-barbers>.

## Run it on your computer

You need Node 24 or later, pnpm, and Docker running.

```bash
pnpm install
cp .env.example .env.local
pnpm db:start
pnpm db:reset
pnpm dev
```

Then open <http://localhost:3000>.

`pnpm db:reset` erases the local database and fills it with a made-up shop. Run it again on a later day to get bookings for that day.

### Sample logins

| Email | Sees |
|---|---|
| `owner@example.com` | Every barber's bookings today, free times and settings |
| `marcus@example.com`, `yusuf@example.com`, `dani@example.com` | Only their own bookings today |

They share one password: `SEED_STAFF_PASSWORD` in `.env.local`. Resetting the database replaces these logins, so sign in again afterwards.

Invitations and password resets are not really sent. Read them at <http://127.0.0.1:54324>.

## Checks

```bash
pnpm check
pnpm exec playwright install chromium
pnpm test:e2e
```

`pnpm check` runs type checks, linting, unit tests and database tests. The second command downloads the test browser and is only needed once.
