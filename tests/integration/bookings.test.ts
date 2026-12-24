import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { londonInstant } from "@/core/time";
import { pool } from "@/db/connection";
import { asStaff, asVisitor } from "@/db/context";
import { findAvailability } from "@/services/availability";
import { findBookingByLink } from "@/services/booking-links";
import { bookOnline, type OnlineBooking } from "@/services/bookings";
import { findPublicShop, listPublicServices } from "@/services/public-shop";
import {
  addWalkIn, bookForClient, getBooking, markBooking, moveBooking, type StaffBooking,
} from "@/services/staff-bookings";
import { admin, at, bookingRow, createOffer, createShop, DENIED, failure, type TestShop } from "./fixtures";

const TUESDAY = "2031-03-04";
const now = new Date("2031-03-03T12:00:00Z");
let shop: TestShop;

beforeEach(async () => {
  shop = await createShop();
  await admin`insert into app.barber_services ${admin(
    shop.barbers.map((barber_id) => ({ shop_id: shop.id, barber_id, service_id: shop.service })),
  )}`;
  await admin`insert into app.working_hours ${admin(
    shop.barbers.flatMap((barber_id) => [
      { shop_id: shop.id, barber_id, weekday: 2, kind: "work", start_time: "09:00", end_time: "17:00" },
      { shop_id: shop.id, barber_id, weekday: 2, kind: "break", start_time: "12:00", end_time: "12:30" },
      { shop_id: shop.id, barber_id, weekday: 7, kind: "work", start_time: "09:00", end_time: "17:00" },
    ]),
  )}`;
});
afterEach(() => shop.remove());
afterAll(async () => { await Promise.all([admin.end(), pool().end()]); });

/** A different new client from a different address each time, unless told otherwise. */
const request = (time: string | Date, extra: Partial<OnlineBooking & { whatsapp?: undefined }> = {}): OnlineBooking => ({
  serviceId: shop.service, barberId: shop.barbers[0], startsAt: typeof time === "string" ? at(time) : time,
  shownPence: 2200, name: "New Person", email: `${randomUUID()}@example.com`, marketingWording: null,
  formKey: randomUUID(), address: randomUUID(), ...extra,
});
const book = (time: string | Date, extra?: Partial<OnlineBooking & { whatsapp?: undefined }>, when = now) =>
  bookOnline(shop.id, request(time, extra), when);
const bookings = () => admin`select * from app.bookings where shop_id = ${shop.id} order by starts_at, barber_id`;
const token = (result: Awaited<ReturnType<typeof bookOnline>>) => {
  if (!result.ok) throw new Error(result.error);
  return result.token;
};

describe("booking online", () => {
  it("saves what the server knows, and gives a link to that booking only", async () => {
    const link = token(await book("10:00", { name: "Alex Test" }));
    const [row, ...others] = await bookings();
    expect(others).toEqual([]);
    expect(row).toMatchObject({
      barber_id: shop.barbers[0], starts_at: at("10:00"), ends_at: at("10:30"), price_pence: 2200,
      status: "confirmed", source: "form", credited_to: null, name_on_booking: "Alex Test",
    });
    expect(await findBookingByLink(link)).toMatchObject({ name_on_booking: "Alex Test", service_name: "Haircut" });
    expect(await findBookingByLink(`${link}x`)).toBeNull();
    // Only a hash is stored, so the table alone opens nothing.
    const stored = JSON.stringify(await admin`select * from app.booking_links where shop_id = ${shop.id}`);
    expect(stored).not.toContain(link);
    await admin`update app.booking_links set expires_at = now() where shop_id = ${shop.id}`;
    expect(await findBookingByLink(link)).toBeNull();
  });

  it("lets one of five people win the same slot and offers the rest the next times", async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => book("10:00")));
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    for (const result of results.filter((item) => !item.ok)) {
      expect(result).toMatchObject({ error: "slot_taken" });
      if (!result.ok && result.error === "slot_taken") {
        expect(result.next.map((slot) => slot.starts_at)).toEqual([at("10:30"), at("10:45"), at("11:00")]);
      }
    }
    expect(await bookings()).toHaveLength(1);
    // The losers leave nothing behind, not even their email.
    expect(await admin`select 1 from app.clients where shop_id = ${shop.id}`).toHaveLength(2);
  });

  it("books once when the button is pressed twice", async () => {
    const same = request("10:00");
    const [first, second] = await Promise.all([bookOnline(shop.id, same, now), bookOnline(shop.id, same, now)]);
    expect(token(first)).toBe(token(second));
    expect(token(await bookOnline(shop.id, same, now))).toBe(token(first));
    expect(await bookings()).toHaveLength(1);
    // Going back and choosing another time is a new booking, not a repeat.
    expect(token(await bookOnline(shop.id, { ...same, startsAt: at("11:00") }, now))).not.toBe(token(first));
    expect(await bookings()).toHaveLength(2);
  });

  it.each([
    ["before opening", "08:45"],
    ["running past closing", "16:45"],
    ["during a break", "12:00"],
    ["running into a break", "11:45"],
    ["between the start times", "10:05"],
    ["during time off", "14:00"],
    ["on a time held for someone else", "15:00"],
  ])("refuses a time %s", async (_, time) => {
    await admin`insert into app.time_off ${admin({
      shop_id: shop.id, barber_id: shop.barbers[0], starts_at: at("14:00"), ends_at: at("14:30"),
    })}`;
    await createOffer(shop, "15:00", "15:30");
    expect(await book(time)).toMatchObject({ ok: false, error: "slot_taken" });
    expect(await bookings()).toHaveLength(0);
  });

  it("allows the last time before closing and either side of a break", async () => {
    for (const time of ["09:00", "11:30", "12:30", "16:30"]) token(await book(time));
  });

  it("refuses the past, short notice and too far ahead", async () => {
    expect(await book("10:00", {}, at("10:01"))).toMatchObject({ error: "slot_taken" });
    expect(await book("10:00", {}, at("09:30"))).toMatchObject({ error: "slot_taken" });
    expect(await book("10:00", {}, new Date("2030-12-01T12:00:00Z"))).toMatchObject({ error: "slot_taken" });
    expect(await bookings()).toHaveLength(0);
  });

  it("uses the shop's clock in summer and winter", async () => {
    // The clocks go forward on 28 March 2027 and back on 31 October 2027.
    for (const [date, stored] of [["2027-03-28", "09:00"], ["2027-10-31", "10:00"]] as const) {
      token(await book(londonInstant(date, 600), {}, new Date(`${date}T00:00:00Z`)));
      const [row] = await admin`
        select 1 from app.bookings where shop_id = ${shop.id} and starts_at = ${`${date}T${stored}:00Z`}`;
      expect(row, date).toBeDefined();
    }
  });

  it("refuses a price that has changed, and anything not on offer", async () => {
    expect(await book("10:00", { shownPence: 0 })).toEqual({ ok: false, error: "price_changed", pence: 2200 });
    const other = await createShop();
    expect(await book("10:00", { barberId: other.barbers[0] })).toMatchObject({ error: "not_offered" });
    expect(await book("10:00", { serviceId: other.service })).toMatchObject({ error: "not_offered" });
    await other.remove();
    await admin`update app.barbers set active = false where id = ${shop.barbers[0]}`;
    expect(await book("10:00")).toMatchObject({ error: "not_offered" });
    expect(await bookings()).toHaveLength(0);
  });
});

describe("someone else's email", () => {
  const known = "client@example.com";
  const wording = "Send me offers";
  const consents = () => admin`select granted, wording, source from app.consent_records where shop_id = ${shop.id}`;

  it("changes nothing on the client's record and looks the same", async () => {
    const before = await admin`select * from app.clients where id = ${shop.client}`;
    const mine = await book("10:00", { email: known, name: "Someone Else", marketingWording: wording });
    const fresh = await book("11:00", { name: "Someone Else", marketingWording: wording });
    expect(Object.keys(mine)).toEqual(Object.keys(fresh));
    expect(await admin`select * from app.clients where id = ${shop.client}`).toEqual(before);

    const opened = await findBookingByLink(token(mine));
    expect(opened?.name_on_booking).toBe("Someone Else");
    expect(JSON.stringify(opened)).not.toContain("Test Client");
    // Only the new client gave consent. For the known one it is just a request.
    expect(await consents()).toEqual([{ granted: true, wording, source: "booking_form" }]);
    expect((await bookings()).map((row) => row.marketing_requested)).toEqual([true, true]);
  });

  it("records no consent unless the box was ticked", async () => {
    token(await book("10:00"));
    expect(await consents()).toEqual([]);
  });

  it("allows 3 upcoming bookings, even when four arrive at once", async () => {
    const slots = [["10:00", 0], ["11:00", 0], ["13:00", 1], ["14:00", 1]] as const;
    const results = await Promise.all(
      slots.map(([time, who]) => book(time, { email: known, barberId: shop.barbers[who] })),
    );
    expect(results.filter((result) => result.ok)).toHaveLength(3);
    expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, error: "refused" }]);
    // A finished or cancelled one makes room.
    await admin`update app.bookings set status = 'cancelled', cancelled_at = now()
                where id = (select id from app.bookings where shop_id = ${shop.id} limit 1)`;
    token(await book("16:00", { email: known }));
  });
});

describe("rate limits", () => {
  it("stops after 6 tries an hour for one email and 20 for one address, counting failures", async () => {
    const email = "busy@example.com";
    for (let count = 0; count < 6; count += 1) {
      expect(await book("08:00", { email })).toMatchObject({ error: "slot_taken" });
    }
    expect(await book("10:00", { email })).toEqual({ ok: false, error: "refused" });
    token(await book("10:00", { email }, new Date(now.getTime() + 60 * 60_000)));

    const address = "203.0.113.9";
    for (let count = 0; count < 20; count += 1) await book("08:00", { address });
    expect(await book("11:00", { address })).toEqual({ ok: false, error: "refused" });
    token(await book("11:00"));

    const stored = JSON.stringify(await admin`select * from app.rate_limits where shop_id = ${shop.id}`);
    expect(stored).not.toContain(address);
    expect(stored).not.toContain(email);
  });
});

describe("staff bookings", () => {
  const owner = () => ({ user_id: shop.owner, shop_id: shop.id });
  const barber = (index: 0 | 1 = 0) => ({ user_id: shop.barberUsers[index], shop_id: shop.id });
  const phone = (time: string, extra: Partial<StaffBooking> = {}): StaffBooking => ({
    serviceId: shop.service, barberId: shop.barbers[0], name: "Phone Client", email: null, startsAt: at(time), ...extra,
  });
  const chair = () => ({ serviceId: shop.service, barberId: shop.barbers[0], name: "Walk-in" });
  async function existing(start: string, end: string, extra = {}) {
    const id = randomUUID();
    await admin`insert into app.bookings ${admin(bookingRow(shop, start, end, { id, ...extra }))}`;
    return id;
  }
  const row = async (id: string) => (await admin`select * from app.bookings where id = ${id}`)[0];

  it("lets a barber book their own chair and an owner any chair", async () => {
    expect(await bookForClient(barber(), phone("10:00"), now)).toMatchObject({ ok: true });
    expect(await bookForClient(owner(), phone("10:00", { barberId: shop.barbers[1] }), now)).toMatchObject({ ok: true });
    expect(await bookForClient(barber(), phone("10:15"), now)).toEqual({ ok: false, error: "slot_taken" });
    expect(await bookForClient(barber(), phone("16:45"), now)).toEqual({ ok: false, error: "outside_hours" });
    expect(await bookForClient(barber(), phone("11:45"), now)).toEqual({ ok: false, error: "outside_hours" });
    expect(await bookForClient(barber(), phone("10:00"), at("11:00"))).toEqual({ ok: false, error: "in_the_past" });
    expect((await bookings()).map((item) => item.source)).toEqual(["staff", "staff"]);
  });

  it("links an email to the right client without changing or showing them", async () => {
    const known = await bookForClient(barber(), phone("10:00", { email: "client@example.com" }), now);
    const fresh = await bookForClient(barber(), phone("11:00", { email: "new@example.com" }), now);
    expect(Object.keys(known)).toEqual(Object.keys(fresh));
    if (!known.ok) throw new Error(known.error);
    expect((await row(known.id))?.client_id).toBe(shop.client);
    const [client] = await admin`select name from app.clients where id = ${shop.client}`;
    expect(client?.name).toBe("Test Client");
    expect((await getBooking(barber(), known.id))?.client_email).toBeNull();
    expect((await getBooking(owner(), known.id))?.client_email).toBe("client@example.com");
  });

  it("stops everyone else touching a chair", async () => {
    const id = await existing("10:00", "10:30");
    const other = await createShop();
    const before = JSON.stringify(await bookings());
    for (const intruder of [barber(1), { user_id: other.owner, shop_id: shop.id }, { user_id: other.owner, shop_id: other.id }]) {
      const attempts = [
        () => bookForClient(intruder, phone("11:00"), now),
        () => addWalkIn(intruder, chair(), at("13:00")),
        () => moveBooking(intruder, id, { barberId: shop.barbers[0], startsAt: at("11:00") }, now),
        () => moveBooking(intruder, id, { barberId: shop.barbers[1], startsAt: at("11:00") }, now),
        () => markBooking(intruder, id, "cancelled", now),
        () => markBooking(intruder, id, "no_show", at("11:00")),
      ];
      for (const attempt of attempts) expect(await attempt()).toMatchObject({ ok: false, error: "not_found" });
      expect(await getBooking(intruder, id)).toBeNull();
    }
    expect(JSON.stringify(await bookings())).toBe(before);
    await other.remove();
  });

  it("stops a barber going round the services", async () => {
    const id = await existing("10:00", "10:30");
    const direct = (extra: object) => failure(() => asStaff(shop.barberUsers[0], (tx) =>
      tx`insert into app.bookings ${tx(bookingRow(shop, "11:00", "11:30", { source: "staff", client_id: null, ...extra }))}`));
    expect(await direct({ barber_id: shop.barbers[1] })).toMatchObject({ code: DENIED });
    expect(await direct({ source: "form" })).toMatchObject({ code: DENIED });
    expect(await direct({ status: "completed" })).toMatchObject({ code: DENIED });
    const changed = await asStaff(shop.barberUsers[0], (tx) =>
      tx`update app.bookings set price_pence = 1 where id = ${id} returning id`);
    expect(changed).toHaveLength(0);
    expect(await failure(() => asVisitor(shop.id, (tx) =>
      tx`select app.staff_set_booking_status(${id}, 'cancelled', now())`))).toMatchObject({ code: DENIED });
    const other = await createShop();
    expect(await failure(() => asStaff(shop.barberUsers[0], (tx) =>
      tx`select app.client_for_staff_booking(${other.id}, 'Name', 'x@example.com')`))).toMatchObject({ code: DENIED });
    await other.remove();
  });

  it("seats a walk-in now, even in a break, but never over a booking", async () => {
    await existing("13:00", "13:30");
    const late = new Date("2031-03-04T12:30:20Z");
    expect(await addWalkIn(barber(), chair(), at("12:45"))).toEqual({ ok: false, error: "slot_taken" });
    const seated = await addWalkIn(barber(), chair(), late);
    if (!seated.ok) throw new Error(seated.error);
    expect(await row(seated.id)).toMatchObject({
      starts_at: late, ends_at: at("13:00"), source: "walk_in", client_id: null, price_pence: 2200,
    });
    expect(await addWalkIn(barber(), chair(), at("18:00"))).toMatchObject({ ok: true });
  });

  it("gives time back after finishing early or a no-show, and can undo", async () => {
    const id = await existing("10:00", "11:00");
    expect(await markBooking(barber(), id, "completed", at("09:59"))).toEqual({ ok: false, error: "not_started" });
    expect(await addWalkIn(barber(), chair(), at("10:30"))).toEqual({ ok: false, error: "slot_taken" });
    expect(await markBooking(barber(), id, "completed", at("10:30"))).toEqual({ ok: true });
    expect(await row(id)).toMatchObject({ status: "completed", finished_at: at("10:30"), ends_at: at("11:00") });
    expect(await addWalkIn(barber(), chair(), at("10:30"))).toMatchObject({ ok: true });
    // Undoing would put two people in the chair.
    expect(await markBooking(barber(), id, "confirmed", at("10:31"))).toEqual({ ok: false, error: "slot_taken" });
    expect((await row(id))?.status).toBe("completed");

    const missed = await existing("14:00", "14:30");
    expect(await markBooking(owner(), missed, "no_show", at("14:10"))).toEqual({ ok: true });
    expect(await markBooking(owner(), missed, "confirmed", at("14:11"))).toEqual({ ok: true });
    expect((await row(missed))?.status).toBe("confirmed");
    expect(await markBooking(owner(), missed, "no_show", at("14:12"))).toEqual({ ok: true });
    token(await book("14:00", {}, at("09:00")));
  });

  it("cancels for good and puts the time back on sale", async () => {
    const id = await existing("10:00", "10:30");
    expect(await markBooking(barber(), id, "cancelled", now)).toEqual({ ok: true });
    expect(await row(id)).toMatchObject({ status: "cancelled", cancelled_by: "staff", cancelled_at: now });
    expect(await markBooking(barber(), id, "confirmed", now)).toEqual({ ok: false, error: "not_open" });
    expect(await markBooking(barber(), id, "completed", at("11:00"))).toEqual({ ok: false, error: "not_open" });
    token(await book("10:00"));
  });

  it("moves a booking, keeping its length and price", async () => {
    const id = await existing("10:00", "10:45", { price_pence: 1500 });
    await existing("13:00", "13:30");
    const move = (time: string, who: 0 | 1 = 0, by = owner()) =>
      moveBooking(by, id, { barberId: shop.barbers[who], startsAt: at(time) }, now);
    expect(await move("10:15")).toEqual({ ok: true }); // overlapping its own old time
    expect(await move("12:45")).toEqual({ ok: false, error: "slot_taken" });
    expect(await move("16:30")).toEqual({ ok: false, error: "outside_hours" });
    expect(await move("13:00", 1, barber())).toEqual({ ok: false, error: "not_found" });
    expect(await move("13:00", 1)).toEqual({ ok: true });
    expect(await row(id)).toMatchObject({
      barber_id: shop.barbers[1], starts_at: at("13:00"), ends_at: at("13:45"), price_pence: 1500,
    });
    await admin`delete from app.barber_services where barber_id = ${shop.barbers[0]}`;
    expect(await move("15:00")).toEqual({ ok: false, error: "not_offered" });
    await markBooking(owner(), id, "cancelled", now);
    expect(await move("15:00", 1)).toEqual({ ok: false, error: "not_open" });
  });

  it("never puts two people in one chair when staff and clients act at once", async () => {
    const id = await existing("15:00", "15:30");
    const results = await Promise.all([
      book("10:00"), bookForClient(barber(), phone("10:00"), now), bookForClient(owner(), phone("10:15"), now),
      moveBooking(owner(), id, { barberId: shop.barbers[0], startsAt: at("10:00") }, now), book("10:15"),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
  });

  it("offers staff short notice, and a booking's own time when moving it", async () => {
    await existing("10:00", "10:45");
    const query = { serviceId: shop.service, barberId: shop.barbers[0], from: TUESDAY, days: 1 };
    const starts = async (extra: object, when: Date) => {
      const result = await findAvailability(shop.id, { ...query, ...extra }, when);
      return result.ok ? result.days.flatMap((day) => day.slots).map((slot) => slot.starts_at.getTime()) : [];
    };
    expect((await starts({}, at("13:00")))[0]).toBe(at("14:00").getTime());
    expect((await starts({ forStaff: true }, at("13:00")))[0]).toBe(at("13:00").getTime());
    const moving = { barber_id: shop.barbers[0], starts_at: at("10:00"), ends_at: at("10:45") };
    const times = await starts({ forStaff: true, moving }, now);
    expect(times).toContain(at("10:15").getTime());
    expect(times).not.toContain(at("11:30").getTime()); // 45 minutes would run into the break
  });
});

describe("the public page's data", () => {
  it("finds a shop by its address and lists only what can be booked", async () => {
    expect(await findPublicShop(`test-${shop.id}`)).toMatchObject({ id: shop.id });
    expect(await findPublicShop("no-such-shop")).toBeNull();
    await admin`update app.barber_services set price_pence = 3000 where barber_id = ${shop.barbers[1]}`;
    await admin`insert into app.services ${admin({ shop_id: shop.id, name: "Nobody does this", duration_minutes: 30, price_pence: 1 })}`;
    const services = await listPublicServices(shop.id);
    expect(services).toHaveLength(1);
    expect(services[0]).toMatchObject({ least_pence: 2200, most_pence: 3000 });
    expect(services[0]?.barbers).toHaveLength(2);
  });
});
