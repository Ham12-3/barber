import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { addDays, clockOf, formatTime, londonInstant } from "@/core/time";
import { pool } from "@/db/connection";
import { asVisitor } from "@/db/context";
import { findAvailability, type AvailabilityQuery } from "@/services/availability";
import { admin, at, bookingRow, createOffer, createShop, failure, type TestShop } from "./fixtures";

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
      { shop_id: shop.id, barber_id, weekday: 2, kind: "work", start_time: "09:00", end_time: "12:00" },
      { shop_id: shop.id, barber_id, weekday: 2, kind: "break", start_time: "10:00", end_time: "10:30" },
    ]),
  )}`;
});
afterEach(() => shop.remove());
afterAll(async () => { await Promise.all([admin.end(), pool().end()]); });

async function slots(options: Partial<AvailabilityQuery> = {}, when = now) {
  const result = await findAvailability(
    shop.id, { serviceId: shop.service, barberId: shop.barbers[0], from: TUESDAY, days: 1, ...options }, when,
  );
  if (!result.ok) throw new Error(result.error);
  return result.days.flatMap((day) => day.slots);
}
const times = async (options?: Partial<AvailabilityQuery>, when?: Date) =>
  (await slots(options, when)).map((slot) => formatTime(slot.starts_at));

const ALL = ["09:00", "09:15", "09:30", "10:30", "10:45", "11:00", "11:15", "11:30"];

describe("the shop's clock", () => {
  it("agrees with Postgres every 15 minutes around both clock changes", async () => {
    for (const date of ["2027-03-28", "2027-10-31", "2027-06-15"]) {
      const minutes = Array.from({ length: 24 * 4 }, (_, index) => index * 15);
      const rows = await admin<{ at: Date }[]>`
        select (${date}::date + make_interval(mins => m)) at time zone 'Europe/London' as at
        from unnest(${minutes}::integer[]) with ordinality as list(m, place) order by place`;
      minutes.forEach((minute, index) => {
        expect(londonInstant(date, minute), `${date} ${clockOf(minute)}`).toEqual(rows[index]?.at);
      });
    }
  });
});

describe("free times from the real diary", () => {
  it("fits around hours and breaks", async () => expect(await times()).toEqual(ALL));

  it("leaves out bookings, held offers and time off, and gives back cancelled ones", async () => {
    const id = randomUUID();
    await admin`insert into app.bookings ${admin(bookingRow(shop, "09:00", "09:30", { id }))}`;
    await createOffer(shop, "10:30", "11:00");
    await admin`insert into app.time_off ${admin({
      shop_id: shop.id, barber_id: shop.barbers[0], starts_at: at("11:15"), ends_at: at("18:00"),
    })}`;
    expect(await times()).toEqual(["09:30"]);
    await admin`update app.bookings set status = 'cancelled', cancelled_at = now() where id = ${id}`;
    expect(await times()).toEqual(["09:00", "09:15", "09:30"]);
  });

  it("only offers times the database will accept", async () => {
    await admin`insert into app.bookings ${admin(bookingRow(shop, "09:20", "09:40"))}`;
    for (const slot of await slots()) {
      const id = randomUUID();
      const error = await failure(() => asVisitor(shop.id, (tx) => tx`insert into app.bookings ${tx({
        ...bookingRow(shop, "09:00", "09:30"), id, starts_at: slot.starts_at, ends_at: slot.ends_at,
      })}`));
      expect(error, formatTime(slot.starts_at)).toBeNull();
      await admin`delete from app.bookings where id = ${id}`;
    }
    expect(await times()).toEqual(["10:30", "10:45", "11:00", "11:15", "11:30"]);
  });

  it("uses a barber's own price and length", async () => {
    await admin`update app.barber_services set price_pence = 3000, duration_minutes = 60
      where barber_id = ${shop.barbers[0]}`;
    const own = await slots();
    expect(own.map((slot) => formatTime(slot.starts_at))).toEqual(["09:00", "10:30", "10:45", "11:00"]);
    expect(own[0]).toMatchObject({ price_pence: 3000, ends_at: at("10:00") });
    expect((await slots({ barberId: shop.barbers[1] }))[0]?.price_pence).toBe(2200);
  });

  it("gives any-barber times to whoever is quieter that day", async () => {
    await admin`insert into app.bookings ${admin(bookingRow(shop, "09:00", "09:30"))}`;
    const any = await slots({ barberId: null });
    expect(any.map((slot) => formatTime(slot.starts_at))).toEqual(ALL);
    expect(new Set(any.map((slot) => slot.barber_id))).toEqual(new Set([shop.barbers[1]]));
  });

  it("respects the shop's notice and booking window", async () => {
    await admin`update app.shops set booking_notice_minutes = 90, booking_window_days = 7 where id = ${shop.id}`;
    expect(await times({}, at("09:05"))).toEqual(["10:45", "11:00", "11:15", "11:30"]);
    expect(await times({}, at("13:00"))).toEqual([]);
    expect(await times({ from: addDays(TUESDAY, 7) }, at("08:00"))).toEqual(ALL);
    expect(await times({ from: addDays(TUESDAY, 14) }, at("08:00"))).toEqual([]);
    // A date in the past starts from today instead.
    expect(await times({ from: "2020-01-01" }, at("08:00"))).toEqual(await times({}, at("08:00")));
  });

  it("offers nothing for hidden services, barbers who are off, or another shop", async () => {
    const ask = (serviceId: string, barberId: string | null) =>
      findAvailability(shop.id, { serviceId, barberId, from: TUESDAY, days: 1 }, now);
    const other = await createShop();
    await admin`insert into app.barber_services ${admin({
      shop_id: other.id, barber_id: other.barbers[0], service_id: other.service,
    })}`;
    expect(await ask(other.service, null)).toEqual({ ok: false, error: "not_offered" });
    expect(await ask(shop.service, other.barbers[0])).toEqual({ ok: false, error: "not_offered" });
    await other.remove();

    await admin`update app.barbers set active = false where id = ${shop.barbers[0]}`;
    expect(await ask(shop.service, shop.barbers[0])).toEqual({ ok: false, error: "not_offered" });
    await admin`update app.services set active = false where id = ${shop.service}`;
    expect(await ask(shop.service, null)).toEqual({ ok: false, error: "not_offered" });
  });
});
