# Putting ChairFull live

Do these in order. Email comes first and is enough to launch. WhatsApp can follow whenever Meta is ready.

Nothing here has been run against a real hosted account yet, so allow time for surprises. What has been rehearsed on a developer's computer: a clean copy builds and starts with hosted settings, reads the database over an encrypted link, and refuses a database with the wrong certificate. Supabase's London servers do present the certificates that check expects.

**What it costs each month:** Vercel Pro $20, Supabase Pro $25, Resend $0 and then $20 after 100 emails in a day, plus Claude and WhatsApp use. Vercel's free plan is not enough: it isn't for commercial use, and it can't run the job that sends reminders and offers every minute.

Keep every key out of git and out of chats. The setup commands read theirs from a file called `.env.hosted`, which git ignores.

## A free demo

Not built or tried yet. It would show ChairFull online with made-up data, not serve real clients:

- **Vercel Hobby** is free but isn't for commercial use. It refuses to deploy a job that runs more than once a day, so the `crons` line in `vercel.json` would have to go.
- **Supabase Free** allows 2 running projects. It has no backups to download, and pauses a project after a quiet week. Its own scheduler could call `/api/jobs/tick` every minute instead of Vercel's.
- **Resend** is free up to 100 emails a day.
- **The AI** still costs money. Without a key, visitors get the booking form.

## 1. Domain and email

1. Get a domain name. The rest of this page uses `book.example.com`.
2. In [Resend](https://resend.com), add the domain in the Ireland (`eu-west-1`) region, add the DNS records it shows, and wait for it to say verified.
3. Turn **off** open tracking and click tracking for the domain. Tracking would change the private links in our emails.
4. Create an API key that can only send email.

## 2. Supabase

1. Create a project in **London (`eu-west-2`)** on the Pro plan. Free projects pause after a quiet week and have no backups. Give ChairFull its own Supabase organisation: the plan covers a whole organisation, and every other running project in it adds about $10 a month.
2. From the project folder, link it and create the tables. The first command asks for the database password.

   ```bash
   pnpm exec supabase link
   ```

   ```bash
   pnpm exec supabase db push
   ```

   Never run `pnpm db:reset`, `supabase/seed.sql` or `supabase config push` against it. They hold settings for your own computer.
3. In the SQL editor, give the app's login a long random password. Letters and numbers only, because it goes into a web address.

   ```sql
   alter role app_login login password 'PUT-A-LONG-RANDOM-PASSWORD-HERE';
   ```

4. **Database settings:** switch on **Enforce SSL**, and download the certificate.
5. **Data API settings:** the `app` schema must not be in the exposed schemas. It isn't by default.
6. **Authentication:**
   - **URL configuration:** set the site URL to `https://book.example.com`.
   - **Sign in / Providers:** switch off "Allow new users to sign up". Staff are only ever invited. Set the shortest password to 12.
   - **Emails, SMTP settings:** switch on custom SMTP. Host `smtp.resend.com`, port `465`, username `resend`, password your Resend key, sender `bookings@book.example.com`.
   - **Emails, templates:** paste `supabase/templates/invite.html` into **Invite user** and `supabase/templates/recovery.html` into **Reset password**. Without this the links in them don't work.
   - **Rate limits:** switch on **IP address forwarding**. Without it every shop shares one sign-in limit.

## 3. Vercel

1. Push the code to GitHub first, and decide whether the repository should be private. Then create a project from it on the Pro plan. `vercel.json` already picks London and the every-minute job.
2. Add these settings for **Production only**, marked sensitive. Preview copies must not reach the real database.

   | Setting | Value |
   |---|---|
   | `DATABASE_URL` | Supabase's **transaction pooler** address (port 6543), with the user `app_login.<project ref>` and the password from step 2.3 |
   | `DATABASE_CA_CERT` | The whole certificate file from step 2.4. The app won't start without it |
   | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | From Supabase's API settings |
   | `HASH_SECRET`, `CRON_SECRET` | A different random value each: `openssl rand -hex 32` |
   | `APP_URL` | `https://book.example.com` |
   | `AI_MODEL`, `AI_DRAFT_MODEL` | `claude-opus-5-6` for the chat, `claude-sonnet-5-6` for win-back drafts |
   | `ANTHROPIC_API_KEY` | A new key for the live app, with a monthly limit set in the Claude Console |
   | `RESEND_API_KEY`, `EMAIL_FROM` | Your Resend key, and `bookings@book.example.com` |

   Never change `HASH_SECRET` later. Every private link and every saved opt-out depends on it.
3. Switch off automatic preview deployments, or accept that they will fail for lack of settings.
4. Connect the domain, then deploy. The app refuses to start if a setting is missing or still has its example value, and names the setting.

## 4. Add the first shop

Make a file called `.env.hosted` in the project folder:

```
APP_URL=https://book.example.com
SUPABASE_URL=
SUPABASE_SECRET_KEY=
# The "postgres" user, from Supabase's session pooler (port 5432)
ADMIN_DATABASE_URL=
DATABASE_CA_CERT="-----BEGIN CERTIFICATE-----
...
-----END CERTIFICATE-----"
# Only for WhatsApp
WHATSAPP_ACCESS_TOKEN=
```

Then:

```bash
pnpm shop:add --name "Shop name" --slug shop-name --address "1 High Street, London" --owner owner@shop.co.uk
```

The owner gets an email, chooses a password and adds barbers, services and hours under **Settings**.

## 5. Check it before telling anyone

- [ ] Book as a client with your own email. The confirmation arrives, and not in spam.
- [ ] Open the link in it, then move and cancel the booking.
- [ ] Ask the chat to cancel a booking, and use the one-time code.
- [ ] Join the waitlist from a second address, cancel a matching booking, and claim the offer.
- [ ] In Vercel, `/api/jobs/tick` runs every minute and answers 200.
- [ ] `https://book.example.com/dev/inbox` says page not found.
- [ ] A wrong password is refused, and a password reset email arrives.
- [ ] Your privacy notice is published. See below.

## 6. WhatsApp, when you are ready

You need a Meta business account, and a phone number that isn't in use in the WhatsApp app.

1. In [Meta for Developers](https://developers.facebook.com), create a business app and add WhatsApp. Verify the business, and add a payment method: without one, replies stop after the free 1,000 a month.
2. Create a **system user** token that doesn't expire, with `whatsapp_business_messaging`, `whatsapp_business_management` and `business_management`.
3. Add three more settings in Vercel, then deploy again: `WHATSAPP_APP_SECRET` (from the app's basic settings), `WHATSAPP_ACCESS_TOKEN` (the token), and `WHATSAPP_VERIFY_TOKEN` (a random value you make up).
4. In the app's WhatsApp webhook settings, enter `https://book.example.com/api/webhooks/whatsapp` and the same verify token. Subscribe to `messages` and `user_preferences`. Switch the app to **Live**.
5. Send the message templates for approval. The command shows how each one stands, and is safe to repeat. Meta may class the waitlist offer as marketing, which costs more; the command says so if it does.

   ```bash
   pnpm whatsapp:templates --account YOUR-WHATSAPP-BUSINESS-ACCOUNT-ID send
   ```

6. Connect the number to its shop. Each shop has its own number.

   ```bash
   pnpm whatsapp:connect --shop shop-name --number-id META-PHONE-NUMBER-ID --number +442079460000
   ```

7. Message the number yourself: book, cancel, ask for a person, reply as the owner, then send STOP and START.

**Meta's rules on AI.** Meta's terms bar products whose main purpose is an AI assistant, and Meta alone decides what counts. An assistant that books haircuts for one shop looks like the allowed kind, but only Meta can confirm that. This is one reason email launches first.

## Personal data

You, or each shop, are responsible for this. Get proper advice before launch.

- Publish a privacy notice. It should say that chats are answered by an AI, and name who handles the data: Anthropic (keeps Claude Opus 5.6 chats for 30 days), Supabase, Vercel, Resend and, if used, Meta.
- Accept or sign a data processing agreement with each of them.
- Chats are deleted after 6 months. An owner can download or delete a client's data at any time.
- Private booking links appear in web addresses, so Vercel's request logs hold them. Anyone in your Vercel team could open one. Keep that team small.

## When something goes wrong

- **Emails stopped:** look at Resend's limits first. Messages wait and are tried again for about two hours.
- **The AI stopped:** the shop has reached its monthly limit, or the Claude account is out of credit. Clients get the booking form either way.
- **WhatsApp stopped:** check the token, the payment method and the shop's monthly limit, £20 unless changed.
- **A key leaked:** make a new one where it came from, change it in Vercel, deploy again, then delete the old one.
- **A bad release:** use **Instant Rollback** in Vercel. It doesn't undo database changes.

Vercel calls its Cron Jobs a legacy feature and is moving to Schedules. Cron still works. When you switch, point the schedule at the same address, and check that it sends `CRON_SECRET`.
