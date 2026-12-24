import { randomBytes, randomUUID } from "node:crypto";
import postgres, { PostgresError, type Sql } from "postgres";

const address = process.env.LOCAL_ADMIN_DATABASE_URL ?? "";
if (!["127.0.0.1", "localhost"].includes(URL.parse(address)?.hostname ?? "")) {
  throw new Error("Integration tests only run against a local database. Set up .env.local first.");
}

/** Full rights. For arranging and checking tests only, never for the action tested. */
export const admin: Sql = postgres(address, { max: 3 });

const token = () => randomBytes(16).toString("hex");

/** A fixed Tuesday well in the future, so tests never depend on today's date. */
export const at = (time: string) => new Date(`2031-03-04T${time}:00Z`);

export type TestShop = Awaited<ReturnType<typeof createShop>>;

/** A shop with an owner, two barbers, a service and a client. */
export async function createShop() {
  const id = randomUUID();
  const owner = randomUUID();
  const barberUsers = [randomUUID(), randomUUID()] as const;
  const barbers = [randomUUID(), randomUUID()] as const;
  const service = randomUUID();
  const client = randomUUID();

  await admin.begin(async (tx) => {
    await tx`insert into auth.users ${tx(
      [owner, ...barberUsers].map((user) => ({ id: user, email: `${user}@example.com` })),
    )}`;
    await tx`insert into app.shops ${tx({ id, slug: `test-${id}`, name: `Test ${id.slice(0, 6)}` })}`;
    await tx`insert into app.barbers ${tx(
      barbers.map((barber, index) => ({ id: barber, shop_id: id, display_name: `Barber ${index + 1}` })),
    )}`;
    await tx`insert into app.shop_members ${tx([
      { shop_id: id, user_id: owner, role: "owner", barber_id: null },
      { shop_id: id, user_id: barberUsers[0], role: "barber", barber_id: barbers[0] },
      { shop_id: id, user_id: barberUsers[1], role: "barber", barber_id: barbers[1] },
    ])}`;
    await tx`insert into app.services ${tx({
      id: service, shop_id: id, name: "Haircut", duration_minutes: 30, price_pence: 2200,
    })}`;
    await tx`insert into app.clients ${tx({ id: client, shop_id: id, name: "Test Client", email: "client@example.com" })}`;
  });

  return {
    id, owner, barberUsers, barbers, service, client,
    async remove() {
      await admin`delete from app.shops where id = ${id}`;
      await admin`delete from auth.users where id in ${admin([owner, ...barberUsers])}`;
    },
  };
}

export function bookingRow(shop: TestShop, start: string, end: string, extra: Record<string, unknown> = {}) {
  return {
    shop_id: shop.id, client_id: shop.client, barber_id: shop.barbers[0], service_id: shop.service,
    starts_at: at(start), ends_at: at(end), price_pence: 2200, name_on_booking: "Test Client",
    source: "form", ...extra,
  };
}

/** An open waitlist offer for the first barber. */
export async function createOffer(shop: TestShop, start: string, end: string, expiresAt?: Date) {
  const entry = randomUUID();
  const offer = randomUUID();
  await admin`insert into app.waitlist_entries ${admin({
    id: entry, shop_id: shop.id, client_id: shop.client, service_id: shop.service, weekdays: [2],
    earliest_time: "09:00", latest_time: "18:00", from_date: "2031-03-01", to_date: "2031-03-31",
  })}`;
  await admin`insert into app.slot_offers ${admin({
    id: offer, shop_id: shop.id, waitlist_entry_id: entry, barber_id: shop.barbers[0],
    starts_at: at(start), ends_at: at(end), price_pence: 2200, token_hash: token(),
    expires_at: expiresAt ?? new Date(Date.now() + 30 * 60_000),
  })}`;
  return offer;
}

/** Puts at least one row in every shop-owned table, so no table is checked while empty. */
export async function fillEveryTable(shop: TestShop) {
  const common = { shop_id: shop.id };
  const conversation = randomUUID();
  const booking = randomUUID();
  await admin`insert into app.bookings ${admin(bookingRow(shop, "09:00", "09:30", { id: booking }))}`;
  await admin`insert into app.bookings ${admin(bookingRow(shop, "09:00", "09:30", { barber_id: shop.barbers[1] }))}`;
  await createOffer(shop, "10:00", "10:30");
  await admin`insert into app.conversations ${admin({ ...common, id: conversation, session_token_hash: token() })}`;
  const rows: Record<string, Record<string, unknown>> = {
    barber_services: { barber_id: shop.barbers[0], service_id: shop.service },
    working_hours: { barber_id: shop.barbers[0], weekday: 2, kind: "work", start_time: "09:00", end_time: "18:00" },
    time_off: { barber_id: shop.barbers[0], starts_at: at("16:00"), ends_at: at("17:00") },
    client_channels: { client_id: shop.client, channel: "whatsapp", address: "+447700900000", verified_at: new Date() },
    messages: { conversation_id: conversation, author: "client", content: "Hello" },
    verification_codes: {
      conversation_id: conversation, client_id: shop.client, code_hash: token(),
      expires_at: new Date(Date.now() + 5 * 60_000),
    },
    winback_messages: { client_id: shop.client, draft: "Time for a trim?" },
    freed_slots: { barber_id: shop.barbers[0], starts_at: at("14:00"), ends_at: at("14:30"), booking_id: booking },
    booking_links: { booking_id: booking, token_hash: token(), expires_at: at("09:30") },
    booking_proposals: { conversation_id: conversation, action: "book", details: admin.json({}), expires_at: at("09:00") },
    consent_records: { client_id: shop.client, purpose: "marketing_email", granted: true, wording: "Test", source: "test" },
    marketing_suppressions: { email_hash: token() },
    outbound_messages: { kind: "test", to_address: "client@example.com", body: "Test", dedupe_key: token() },
    whatsapp_numbers: {
      phone_number_id: String(Math.floor(Math.random() * 1e14) + 1e14), display_number: "+442079460000",
    },
    webhook_events: { provider: "test", event_id: token() },
    usage_records: { kind: "ai", cost_micros: 1, currency: "USD" },
    rate_limits: { key_hash: token(), window_start: new Date() },
    audit_log: { actor_type: "system", action: "test" },
  };
  for (const [table, row] of Object.entries(rows)) {
    await admin`insert into app.${admin(table)} ${admin({ ...common, ...row })}`;
  }
  return { conversation, booking };
}

export async function shopTables(): Promise<string[]> {
  const rows = await admin<{ name: string }[]>`
    select tablename as name from pg_tables where schemaname = 'app' order by tablename`;
  return rows.map((row) => row.name);
}

/** Waits until another connection is held up by a lock, so a test can meet it halfway. */
export async function someoneIsWaiting() {
  for (let look = 0; look < 100; look += 1) {
    const rows = await admin`
      select 1 from pg_stat_activity
      where wait_event_type = 'Lock' and usename = 'app_login' and datname = current_database()`;
    if (rows.length > 0) return;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error("Nobody was held up");
}

/** The Postgres error a query fails with, or null if it works. */
export async function failure(work: () => Promise<unknown>): Promise<{ code: string; constraint: string } | null> {
  try {
    await work();
    return null;
  } catch (error) {
    if (!(error instanceof PostgresError)) throw error;
    return { code: error.code, constraint: error.constraint_name ?? "" };
  }
}

export const DENIED = "42501"; // no permission, or blocked by row level security
export const OVERLAP = "23P01";
export const BROKEN_LINK = "23503";
export const BROKEN_CHECK = "23514";
