import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { marketingWording } from "@/core/consent";
import { pool } from "@/db/connection";
import { asStaff, asVisitor } from "@/db/context";
import { bookOnline } from "@/services/bookings";
import { deleteClient, exportClient, findClients, getClient } from "@/services/clients";
import { linkToken } from "@/services/links";
import { claimOffer } from "@/services/offers";
import { hashToken } from "@/services/secrets";
import { createOpenShop } from "./chat-helpers";
import { admin, at, bookingRow, createShop, DENIED, failure, shopTables, type TestShop } from "./fixtures";

vi.mock("@/messaging", async () => (await import("./chat-helpers")).fakeMessaging);

const now = new Date("2031-03-03T12:00:00Z");
const NAME = "Zebedee Quill";
const EMAIL = "zebedee.quill@example.com";

let shop: TestShop;
beforeEach(async () => {
  shop = await createOpenShop();
  await admin`update app.clients set name = ${NAME}, email = ${EMAIL} where id = ${shop.client}`;
});
afterEach(() => shop.remove());
afterAll(async () => { await Promise.all([admin.end(), pool().end()]); });

const owner = () => ({ user_id: shop.owner, shop_id: shop.id });
const common = () => ({ shop_id: shop.id, client_id: shop.client });
const consent = (granted: boolean) => admin`insert into app.consent_records ${admin({
  ...common(), purpose: "marketing_email", granted, wording: "Test", source: "test",
})}`;

/** Something in every place a client's name, email or words can end up. */
async function fillEverywhere() {
  const [verified, booked, typed, unrelated] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await admin`insert into app.conversations ${admin([
    { id: verified, shop_id: shop.id, client_id: shop.client, verified_until: at("12:00"), session_token_hash: randomUUID() },
    ...[booked, typed, unrelated].map((id) => ({
      id, shop_id: shop.id, client_id: null, verified_until: null, session_token_hash: randomUUID() })),
  ])}`;
  await admin`insert into app.messages ${admin([
    { shop_id: shop.id, conversation_id: verified, author: "client", content: "Verified words" },
    { shop_id: shop.id, conversation_id: booked, author: "client", content: `I'm ${NAME}` },
    { shop_id: shop.id, conversation_id: typed, author: "client", content: `It's ${EMAIL.toUpperCase()}` },
    { shop_id: shop.id, conversation_id: unrelated, author: "client", content: "Somebody else's words" },
  ])}`;
  const booking = randomUUID();
  await admin`insert into app.bookings ${admin(bookingRow(shop, "09:00", "09:30", {
    id: booking, name_on_booking: NAME, status: "completed", conversation_id: booked, request_key: randomUUID(),
  }))}`;
  await admin`insert into app.booking_links ${admin({
    shop_id: shop.id, booking_id: booking, token_hash: randomUUID(), expires_at: at("18:00") })}`;
  await admin`insert into app.booking_proposals ${admin({
    shop_id: shop.id, conversation_id: booked, action: "book", details: admin.json({ name: NAME, email: EMAIL }), expires_at: at("09:00") })}`;
  await admin`insert into app.verification_codes ${admin({
    ...common(), conversation_id: verified, code_hash: randomUUID(), expires_at: new Date(Date.now() + 60_000) })}`;
  await admin`insert into app.client_channels ${admin({
    ...common(), channel: "whatsapp", address: "+447700900123", verified_at: now })}`;
  await admin`insert into app.winback_messages ${admin([
    { ...common(), draft: `Hi ${NAME}`, final_text: `Hello ${NAME}`, status: "sent", approved_at: now, sent_at: now },
    { ...common(), draft: `Again ${NAME}`, final_text: null, status: "draft", approved_at: null, sent_at: null },
  ])}`;
  await admin`insert into app.outbound_messages ${admin([
    { ...common(), kind: "test", to_address: EMAIL, status: "sent", dedupe_key: randomUUID() },
    { ...common(), kind: "test", to_address: EMAIL, status: "queued", dedupe_key: randomUUID() },
  ])}`;
  const token = await offered();
  return { unrelated, booking, token };
}

/** On the waitlist, with a slot held for them. */
async function offered(start = "14:00", end = "14:30") {
  const [entry, offer] = [randomUUID(), randomUUID()];
  const token = linkToken("offer-link", offer);
  await admin`insert into app.waitlist_entries ${admin({
    ...common(), id: entry, service_id: shop.service, name: NAME, token_hash: randomUUID(), weekdays: [2],
    earliest_time: "09:00", latest_time: "18:00", from_date: "2031-03-01", to_date: "2031-03-31",
  })}`;
  await admin`insert into app.slot_offers ${admin({
    id: offer, shop_id: shop.id, waitlist_entry_id: entry, barber_id: shop.barbers[0], starts_at: at(start), ends_at: at(end),
    price_pence: 2200, token_hash: hashToken(token), expires_at: at("08:00"),
  })}`;
  return token;
}

const book = (email = EMAIL, wording: string | null = null, time = "11:00") => bookOnline(shop.id, {
  serviceId: shop.service, barberId: shop.barbers[0], startsAt: at(time), shownPence: 2200, name: NAME, email,
  marketingWording: wording, formKey: randomUUID(), address: randomUUID(),
}, now);

describe("finding and exporting", () => {
  it("finds a client by part of their name or email, taking symbols literally", async () => {
    expect(await findClients(owner(), "zebed")).toMatchObject([{ id: shop.client, email: EMAIL }]);
    expect(await findClients(owner(), "QUILL@")).toHaveLength(1);
    expect(await findClients(owner(), "%")).toEqual([]);
  });

  it("gives a copy of everything held about them, and nobody else's", async () => {
    await fillEverywhere();
    const data = await exportClient(owner(), shop.client, now);
    expect(data).toMatchObject({
      client: { name: NAME, email: EMAIL }, bookings: [{ starts: "2031-03-04 09:00", status: "completed" }],
      waitlist: [{ name: NAME }], waitlist_offers: [{ time_offered: "2031-03-04 14:00" }], other_contacts: [{ address: "+447700900123" }],
    });
    const text = JSON.stringify(data);
    for (const words of ["Verified words", `I'm ${NAME}`, EMAIL.toUpperCase(), `Hello ${NAME}`]) expect(text).toContain(words);
    expect(text).not.toContain("Somebody else's words");
    // Nothing that would open a private link.
    expect(text).not.toMatch(/token|hash/);
  });
});

describe("deleting a client", () => {
  it("leaves nothing anywhere that says who they are", async () => {
    const { unrelated, booking } = await fillEverywhere();
    await consent(true);
    expect(await deleteClient(owner(), shop.client)).toEqual({ ok: true });

    for (const table of await shopTables()) {
      const column = table === "shops" ? "id" : "shop_id";
      const rows = JSON.stringify(await admin`select * from app.${admin(table)} where ${admin(column)} = ${shop.id}`).toLowerCase();
      for (const trace of ["zebedee", "quill", "+447700900123", "verified words"]) expect(rows, table).not.toContain(trace);
    }
    // The diary and the results still add up, and other chats are untouched.
    expect((await admin`select * from app.bookings where id = ${booking}`)[0]).toMatchObject({
      name_on_booking: "Deleted client", status: "completed", price_pence: 2200 });
    expect(await admin`select 1 from app.messages where conversation_id = ${unrelated}`).toHaveLength(1);
    // Nothing still to be sent, no verified chat, no slot held.
    expect(await admin`select 1 from app.outbound_messages where shop_id = ${shop.id} and status = 'queued'`).toHaveLength(0);
    expect(await admin`select 1 from app.conversations where shop_id = ${shop.id} and verified_until is not null`).toHaveLength(0);
    expect(await admin`select 1 from app.busy_periods where shop_id = ${shop.id} and kind = 'offer'`).toHaveLength(0);
    expect(await getClient(owner(), shop.client, now)).toBeNull();
    expect(await exportClient(owner(), shop.client, now)).toBeNull();
    expect(await deleteClient(owner(), shop.client)).toEqual({ ok: false, error: "not_found" });
  });

  it("refuses while they have a booking to come", async () => {
    expect((await book()).ok).toBe(true);
    expect(await deleteClient(owner(), shop.client)).toEqual({ ok: false, error: "has_booking" });
    expect(await getClient(owner(), shop.client, now)).toMatchObject({ name: NAME, email: EMAIL });
  });

  it("remembers an opt-out if the email comes back, even with the box ticked", async () => {
    await consent(false);
    await deleteClient(owner(), shop.client);
    expect(JSON.stringify(await admin`select * from app.marketing_suppressions where shop_id = ${shop.id}`)).not.toContain(EMAIL);
    expect((await book(EMAIL, marketingWording("Test"))).ok).toBe(true);
    const granted = () => admin`select 1 from app.consent_records where shop_id = ${shop.id} and granted`;
    expect(await granted()).toHaveLength(0);
    // Someone who never opted out can still say yes.
    expect((await book("new@example.com", marketingWording("Test"), "12:00")).ok).toBe(true);
    expect(await granted()).toHaveLength(1);
  });

  it("keeps no opt-out for someone who never made one", async () => {
    await deleteClient(owner(), shop.client);
    expect(await admin`select 1 from app.marketing_suppressions where shop_id = ${shop.id}`).toHaveLength(0);
  });

  it("is refused for a barber, a visitor and another shop's owner", async () => {
    const other = await createShop();
    for (const user_id of [shop.barberUsers[0], other.owner]) {
      const intruder = { user_id, shop_id: shop.id };
      expect(await findClients(intruder, "zebedee")).toEqual([]);
      expect(await getClient(intruder, shop.client, now)).toBeNull();
      expect(await exportClient(intruder, shop.client, now)).toBeNull();
      expect(await deleteClient(intruder, shop.client)).toMatchObject({ ok: false });
      // Straight to the database, past the service.
      const [row] = await asStaff(user_id, (tx) => tx`select app.delete_client_data(${shop.client}, 'x') as answer`);
      expect(row).toEqual({ answer: "not_found" });
    }
    const error = await failure(() => asVisitor(shop.id, (tx) => tx`select app.delete_client_data(${shop.client}, 'x')`));
    expect(error?.code).toBe(DENIED);
    expect(await getClient(owner(), shop.client, now)).toMatchObject({ name: NAME });
    await other.remove();
  });

  it("never attaches a booking to a deleted client, or gets stuck, when both happen at once", async () => {
    let email = EMAIL;
    for (let round = 0; round < 6; round += 1) {
      const token = await offered(`${10 + round}:00`, `${10 + round}:30`);
      await Promise.all([deleteClient(owner(), shop.client), claimOffer(token, now), book(email, null, `${10 + round}:30`)]);
      const lost = await admin`
        select 1 from app.bookings b join app.clients c on c.id = b.client_id
        where b.shop_id = ${shop.id} and c.anonymised_at is not null and b.status = 'confirmed'`;
      expect(lost).toHaveLength(0);
      // Start again with a fresh client.
      await admin`delete from app.booking_links where shop_id = ${shop.id}`;
      await admin`delete from app.bookings where shop_id = ${shop.id}`;
      email = `${round}.${EMAIL}`;
      const [next] = await admin`
        insert into app.clients ${admin({ shop_id: shop.id, name: NAME, email })} returning id`;
      shop.client = next!.id;
    }
  });
});
