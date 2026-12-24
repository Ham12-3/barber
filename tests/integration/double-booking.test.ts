import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, afterEach, describe, expect, it } from "vitest";
import { pool } from "@/db/connection";
import { asVisitor } from "@/db/context";
import { admin, at, bookingRow, createOffer, createShop, failure, OVERLAP, type TestShop } from "./fixtures";

let shop: TestShop;
beforeEach(async () => { shop = await createShop(); });
afterEach(() => shop.remove());
afterAll(async () => { await Promise.all([admin.end(), pool().end()]); });

const book = (start: string, end: string, extra = {}) =>
  failure(() => asVisitor(shop.id, (tx) => tx`insert into app.bookings ${tx(bookingRow(shop, start, end, extra))}`));

/** Holds everyone at the line until all have arrived, so they really do collide. */
function startLine(runners: number) {
  let release = () => {};
  const open = new Promise<void>((resolve) => { release = resolve; });
  return () => {
    runners -= 1;
    if (runners === 0) release();
    return open;
  };
}

describe("two people booking the same slot", () => {
  it("lets exactly one of five simultaneous requests win", async () => {
    const ready = startLine(5);
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        failure(() =>
          asVisitor(shop.id, async (tx) => {
            await tx`select 1`;
            await ready();
            await tx`insert into app.bookings ${tx(bookingRow(shop, "10:00", "10:30"))}`;
          }),
        ),
      ),
    );
    expect(results.filter((error) => error === null)).toHaveLength(1);
    // Postgres reports a clash, or a deadlock when several wait on each other.
    for (const error of results) if (error) expect([OVERLAP, "40P01"]).toContain(error.code);
    expect(await admin`select 1 from app.bookings where shop_id = ${shop.id}`).toHaveLength(1);
  });

  it.each([
    ["starting before the end", "10:15", "10:45"],
    ["ending after the start", "09:45", "10:15"],
    ["inside", "10:10", "10:20"],
    ["all the way around", "09:00", "11:00"],
  ])("refuses an overlap %s", async (_, start, end) => {
    expect(await book("10:00", "10:30")).toBeNull();
    expect(await book(start, end)).toMatchObject({ code: OVERLAP, constraint: "busy_periods_no_double_booking" });
  });

  it("allows bookings back to back and with another barber", async () => {
    expect(await book("10:00", "10:30")).toBeNull();
    expect(await book("10:30", "11:00")).toBeNull();
    expect(await book("09:30", "10:00")).toBeNull();
    expect(await book("10:00", "10:30", { barber_id: shop.barbers[1] })).toBeNull();
  });

  it("frees the slot when a booking is cancelled, and guards it if restored", async () => {
    const id = randomUUID();
    expect(await book("10:00", "10:30", { id })).toBeNull();
    await admin`update app.bookings set status = 'cancelled', cancelled_at = now() where id = ${id}`;
    expect(await book("10:00", "10:30")).toBeNull();
    const restored = await failure(
      () => admin`update app.bookings set status = 'confirmed', cancelled_at = null where id = ${id}`,
    );
    expect(restored?.code).toBe(OVERLAP);
  });

  it("keeps the old time when a move fails", async () => {
    const id = randomUUID();
    expect(await book("10:00", "10:30", { id })).toBeNull();
    expect(await book("11:00", "11:30")).toBeNull();
    const move = (start: string, end: string) =>
      failure(() => asVisitor(shop.id, (tx) => tx`
        update app.bookings set starts_at = ${at(start)}, ends_at = ${at(end)} where id = ${id}`));
    expect((await move("11:15", "11:45"))?.code).toBe(OVERLAP);
    expect((await book("10:00", "10:30"))?.code).toBe(OVERLAP);
    expect(await move("12:00", "12:30")).toBeNull();
    expect(await book("10:00", "10:30")).toBeNull();
  });
});

describe("time off", () => {
  const takeTimeOff = (start: string, end: string) =>
    failure(() => admin`insert into app.time_off ${admin({
      shop_id: shop.id, barber_id: shop.barbers[0], starts_at: at(start), ends_at: at(end),
    })}`);

  it("refuses bookings during time off, and time off over a booking", async () => {
    expect(await takeTimeOff("12:00", "14:00")).toBeNull();
    expect(await book("13:30", "14:30")).toMatchObject({ constraint: "busy_periods_not_during_time_off" });
    expect(await book("14:00", "14:30")).toBeNull();
    expect((await takeTimeOff("14:15", "15:00"))?.code).toBe(OVERLAP);
  });

  it("allows a holiday to include a day the shop is shut", async () => {
    expect(await takeTimeOff("09:00", "18:00")).toBeNull();
    expect(await takeTimeOff("12:00", "13:00")).toBeNull();
  });

  it("opens the time again when time off is removed", async () => {
    expect(await takeTimeOff("12:00", "14:00")).toBeNull();
    await admin`delete from app.time_off where shop_id = ${shop.id}`;
    expect(await book("12:00", "12:30")).toBeNull();
  });
});

describe("waitlist offers", () => {
  // The same steps the claim service will use in phase 5.
  const claim = (offer: string, ready?: () => Promise<void>) =>
    asVisitor(shop.id, async (tx) => {
      await tx`select 1`;
      await ready?.();
      const [won] = await tx`
        update app.slot_offers set status = 'claimed'
        where id = ${offer} and status = 'open' and expires_at > now() returning id`;
      if (!won) return false;
      await tx`insert into app.bookings ${tx(
        bookingRow(shop, "10:00", "10:30", { slot_offer_id: offer, source: "waitlist", credited_to: "waitlist" }),
      )}`;
      return true;
    });

  it("holds the slot while an offer is open, then releases it", async () => {
    const offer = await createOffer(shop, "10:00", "10:30");
    expect((await book("10:00", "10:30"))?.code).toBe(OVERLAP);
    await admin`update app.slot_offers set status = 'expired' where id = ${offer}`;
    expect(await book("10:00", "10:30")).toBeNull();
  });

  it("refuses an offer for a slot that is already booked", async () => {
    expect(await book("10:00", "10:30")).toBeNull();
    expect((await failure(() => createOffer(shop, "10:00", "10:30")))?.code).toBe(OVERLAP);
  });

  it("lets exactly one of five simultaneous claims win", async () => {
    const offer = await createOffer(shop, "10:00", "10:30");
    const ready = startLine(5);
    const results = await Promise.all(Array.from({ length: 5 }, () => claim(offer, ready)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await admin`select 1 from app.bookings where shop_id = ${shop.id}`).toHaveLength(1);
  });

  it("refuses an expired offer even if no job has closed it yet", async () => {
    const offer = await createOffer(shop, "10:00", "10:30", new Date(Date.now() - 1000));
    expect(await claim(offer)).toBe(false);
    expect(await admin`select 1 from app.bookings where shop_id = ${shop.id}`).toHaveLength(0);
  });
});
