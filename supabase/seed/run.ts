import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { addDays, weekdayOf } from "../../src/core/time";
import { linkToken } from "../../src/services/links";
import { hashToken } from "../../src/services/secrets";
import { buildDiary, HISTORY_DAYS } from "./diary";
import { barbers, clients, hoursFor, PRETEND_NUMBER_ID, services, shop } from "./shop";

const settings = {
  database: required("LOCAL_ADMIN_DATABASE_URL"),
  auth: required("SUPABASE_URL"),
  secret: required("SUPABASE_SECRET_KEY"),
  password: required("SEED_STAFF_PASSWORD"),
};
for (const address of [settings.database, settings.auth]) {
  if (!["127.0.0.1", "localhost"].includes(new URL(address).hostname)) {
    throw new Error("Refusing to seed: this script only runs against a local database.");
  }
}

const sql = postgres(settings.database, { max: 1 });
const auth = createClient(settings.auth, settings.secret, { auth: { persistSession: false } });

try {
  const [existing] = await sql`select 1 from app.shops where slug = ${shop.slug}`;
  if (existing) throw new Error("The sample shop already exists. Run pnpm db:reset to start again.");

  // Messages "sent" from the database this replaces.
  await rm(".dev-inbox.jsonl", { force: true });

  const [clock] = await sql<{ today: string; minutes: number }[]>`
    select (now() at time zone 'Europe/London')::date::text as today,
           (extract(epoch from (now() at time zone 'Europe/London')::time) / 60)::integer as minutes`;
  if (!clock) throw new Error("Could not read the time from the database.");
  const { today, minutes } = clock;

  const staff = new Map<string, string>();
  for (const key of ["owner", ...barbers.map((barber) => barber.key)]) {
    const { data, error } = await auth.auth.admin.createUser({
      email: `${key}@example.com`,
      password: settings.password,
      email_confirm: true,
    });
    if (error) throw new Error(`Could not create the login for ${key}: ${error.message}`);
    staff.set(key, data.user.id);
  }

  await sql.begin(async (tx) => {
    const shopId = randomUUID();
    await tx`insert into app.shops ${tx({ id: shopId, ...shop })}`;

    // Not a real number: Ofcom keeps these for drama. "pnpm whatsapp:pretend" writes to it.
    await tx`insert into app.whatsapp_numbers ${tx({
      shop_id: shopId, phone_number_id: PRETEND_NUMBER_ID, display_number: "+442079460000",
    })}`;

    const barberIds = new Map(barbers.map((barber) => [barber.key, randomUUID()]));
    const barberId = (key: string) => lookup(barberIds, key);
    await tx`insert into app.barbers ${tx(
      barbers.map((barber, index) => ({
        id: barberId(barber.key), shop_id: shopId, display_name: barber.name, sort_order: index,
      })),
    )}`;

    await tx`insert into app.shop_members ${tx([
      { shop_id: shopId, user_id: lookup(staff, "owner"), role: "owner", barber_id: null },
      ...barbers.map((barber) => ({
        shop_id: shopId, user_id: lookup(staff, barber.key), role: "barber", barber_id: barberId(barber.key),
      })),
    ])}`;

    const serviceIds = new Map<string, string>(services.map((service) => [service.key, randomUUID()]));
    await tx`insert into app.services ${tx(
      services.map((service, index) => ({
        id: lookup(serviceIds, service.key), shop_id: shopId, name: service.name,
        description: service.description, duration_minutes: service.minutes,
        price_pence: service.pence, sort_order: index,
      })),
    )}`;
    await tx`insert into app.barber_services ${tx(
      barbers.flatMap((barber) =>
        services
          .filter((service) => !barber.notOffered.includes(service.key))
          .map((service) => ({
            shop_id: shopId, barber_id: barberId(barber.key), service_id: lookup(serviceIds, service.key),
            price_pence: barber.priceOverrides[service.key] ?? null,
          })),
      ),
    )}`;

    await tx`insert into app.working_hours ${tx(
      barbers.flatMap((barber) =>
        [1, 2, 3, 4, 5, 6, 7]
          .filter((weekday) => !barber.daysOff.includes(weekday))
          .flatMap((weekday) => {
            const hours = hoursFor(weekday);
            const row = { shop_id: shopId, barber_id: barberId(barber.key), weekday };
            return [
              { ...row, kind: "work", start_time: hours.open, end_time: hours.close },
              { ...row, kind: "break", start_time: hours.breakStart, end_time: hours.breakEnd },
            ];
          }),
      ),
    )}`;

    // Dani is away for five days next week. The shop shuts on public holidays.
    const timeOff: { barber: string; date: string; days: number; reason: string; group_id: string | null }[] = [
      { barber: "dani", date: addDays(today, 7), days: 5, reason: "Holiday", group_id: null },
    ];
    for (let day = -HISTORY_DAYS; day <= 30; day += 1) {
      const date = addDays(today, day);
      if (day === 0 || !["12-25", "12-26", "01-01"].includes(date.slice(5))) continue;
      const group = randomUUID();
      for (const barber of barbers) {
        timeOff.push({ barber: barber.key, date, days: 1, reason: "Shop closed", group_id: group });
      }
    }
    await tx`
      insert into app.time_off (shop_id, barber_id, starts_at, ends_at, reason, group_id)
      select ${shopId}, row.barber_id,
             row.date::timestamp at time zone 'Europe/London',
             (row.date + row.days)::timestamp at time zone 'Europe/London',
             row.reason, row.group_id
      from jsonb_to_recordset(${tx.json(timeOff.map((row) => ({ ...row, barber_id: barberId(row.barber) })))})
        as row(barber_id uuid, date date, days integer, reason text, group_id uuid)`;

    const clientIds = clients.map(() => randomUUID());
    await tx`insert into app.clients ${tx(
      clients.map((client, index) => ({
        id: at(clientIds, index), shop_id: shopId, name: client.name,
        email: `${client.name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`,
        created_at: new Date(Date.now() - (HISTORY_DAYS + 7) * 86_400_000),
      })),
    )}`;
    // Roughly two in three ticked the marketing box. The rest never did.
    await tx`insert into app.consent_records ${tx(
      clientIds.filter((_, index) => index % 3 !== 2).map((clientId) => ({
        shop_id: shopId, client_id: clientId, purpose: "marketing_email", granted: true,
        wording: "Email me offers and reminders to rebook. You can opt out at any time.",
        source: "seed",
      })),
    )}`;

    const closed = new Set(
      timeOff.flatMap((row) => Array.from({ length: row.days }, (_, day) => `${row.barber} ${addDays(row.date, day)}`)),
    );
    const diary = buildDiary(today, minutes, (barber, date) => closed.has(`${barber} ${date}`));
    await tx`
      insert into app.bookings
        (shop_id, client_id, barber_id, service_id, starts_at, ends_at, status, price_pence,
         name_on_booking, source, cancelled_at, cancelled_by, created_at)
      select ${shopId}, row.client_id, row.barber_id, row.service_id, starts_at,
             starts_at + make_interval(mins => row.minutes), row.status, row.pence, row.name, row.source,
             case when row.status = 'cancelled' then starts_at - interval '1 day' end,
             case when row.status = 'cancelled' then 'client'::app.actor_type end,
             case when row.source = 'walk_in' then starts_at else least(starts_at - interval '4 days', now()) end
      from jsonb_to_recordset(${tx.json(
        diary.map((row) => ({
          client_id: row.client === null ? null : at(clientIds, row.client),
          name: row.client === null ? "Walk-in" : at(clients, row.client).name,
          barber_id: barberId(row.barber),
          service_id: lookup(serviceIds, row.service),
          date: row.date, start: row.start, minutes: row.minutes, pence: row.pence, status: row.status,
          source: row.client === null ? "walk_in" : row.client % 2 === 0 ? "form" : "staff",
        })),
      )}) as row(client_id uuid, name text, barber_id uuid, service_id uuid, date date, start integer,
                 minutes integer, pence integer, status app.booking_status, source app.booking_source)
      cross join lateral (
        -- Local time first, then to UTC, so 09:00 is 09:00 on both sides of a clock change.
        select (row.date + make_interval(mins => row.start)) at time zone 'Europe/London' as starts_at
      ) as slot`;

    // These clients booked days ago. Only their reminders are still to come.
    await tx`delete from app.outbound_messages where shop_id = ${shopId} and kind = 'booking_confirmed'`;

    // Four people waiting for a beard trim, which is short enough to fit any
    // cancellation, so cancelling in the diary shows an offer going out.
    await tx`insert into app.waitlist_entries ${tx([0, 1, 2, 3].map((index) => {
      const id = randomUUID();
      return {
        id, shop_id: shopId, client_id: at(clientIds, index), token_hash: hashToken(linkToken("waitlist-link", id)),
        service_id: lookup(serviceIds, "beard"), weekdays: [1, 2, 3, 4, 5, 6, 7],
        earliest_time: "08:00", latest_time: "20:00", from_date: today, to_date: addDays(today, 14),
        created_at: new Date(Date.now() - (4 - index) * 3_600_000),
      };
    }))}`;

    // Some of this month's online bookings came from a chat, a waitlist offer or
    // a win-back message, so the results page has something to show. Each has
    // its real cause behind it, as the database insists.
    const online = await tx<{ id: string; client_id: string; barber_id: string; service_id: string; starts_at: Date; ends_at: Date; price_pence: number; created_at: Date }[]>`
      select id, client_id, barber_id, service_id, starts_at, ends_at, price_pence, created_at from app.bookings
      where shop_id = ${shopId} and source = 'form' and status <> 'cancelled'
        and to_char(starts_at at time zone 'Europe/London', 'YYYY-MM') = ${today.slice(0, 7)}
      order by starts_at, id`;
    for (const [index, booking] of online.slice(0, 15).entries()) {
      const cause = randomUUID();
      const { created_at } = booking;
      if (index === 1) {
        await tx`insert into app.winback_messages ${tx({
          id: cause, shop_id: shopId, client_id: booking.client_id, status: "sent",
          draft: "Hi there, it's been a while. We'd love to see you.", final_text: "Hi there, it's been a while. We'd love to see you.",
          approved_at: created_at, sent_at: created_at, created_at,
        })}`;
        await tx`update app.bookings set credited_to = 'winback', winback_message_id = ${cause} where id = ${booking.id}`;
      } else if (index === 2 || index === 6) {
        const entry = randomUUID();
        const day = today; // Only shown to people still waiting, so any date will do.
        await tx`insert into app.waitlist_entries ${tx({
          id: entry, shop_id: shopId, client_id: booking.client_id, service_id: booking.service_id, status: "fulfilled",
          weekdays: [1, 2, 3, 4, 5, 6, 7], earliest_time: "08:00", latest_time: "20:00", from_date: day, to_date: day, created_at,
        })}`;
        await tx`insert into app.slot_offers ${tx({
          id: cause, shop_id: shopId, waitlist_entry_id: entry, barber_id: booking.barber_id, status: "claimed",
          starts_at: booking.starts_at, ends_at: booking.ends_at, price_pence: booking.price_pence,
          token_hash: hashToken(linkToken("offer-link", cause)), expires_at: created_at, created_at,
        })}`;
        await tx`update app.bookings set source = 'waitlist', credited_to = 'waitlist', slot_offer_id = ${cause} where id = ${booking.id}`;
      } else {
        await tx`insert into app.conversations ${tx({
          id: cause, shop_id: shopId, session_token_hash: hashToken(randomUUID()), last_message_at: created_at, created_at,
        })}`;
        await tx`insert into app.messages ${tx({
          shop_id: shopId, conversation_id: cause, author: "client", content: "Yes please, book me in", created_at,
        })}`;
        await tx`update app.bookings set source = 'ai', credited_to = 'ai', conversation_id = ${cause} where id = ${booking.id}`;
      }
    }

    const count = (status: string) => diary.filter((row) => row.status === status).length;
    console.log(
      `Seeded ${shop.name}: ${barbers.length} barbers, ${services.length} services, ${clients.length} clients, ` +
        `${diary.length} bookings (${count("completed")} completed, ${count("no_show")} no-shows, ` +
        `${count("cancelled")} cancelled, ${count("confirmed")} upcoming). Today is weekday ${weekdayOf(today)}.`,
    );
  });
  console.log("Staff logins: owner, marcus, yusuf and dani @example.com. The password is SEED_STAFF_PASSWORD in .env.local.");
} finally {
  await sql.end();
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Copy .env.example to .env.local first.`);
  return value;
}

function lookup(map: Map<string, string>, key: string): string {
  const value = map.get(key);
  if (!value) throw new Error(`Unknown seed key: ${key}`);
  return value;
}

function at<T>(list: T[], index: number): T {
  const value = list[index];
  if (value === undefined) throw new Error(`Nothing at position ${index}`);
  return value;
}
