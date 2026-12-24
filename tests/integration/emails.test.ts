import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pool } from "@/db/connection";
import { asStaff } from "@/db/context";
import { cancelByLink, findBookingByLink, moveByLink, setMarketing } from "@/services/booking-links";
import { bookOnline, type OnlineBooking } from "@/services/bookings";
import { deliverDue } from "@/services/outbox";
import { markBooking, moveBooking } from "@/services/staff-bookings";
import { createOpenShop, later as after, outbox } from "./chat-helpers";
import { admin, at, bookingRow, DENIED, failure, someoneIsWaiting, type TestShop } from "./fixtures";

vi.mock("@/messaging", async () => (await import("./chat-helpers")).fakeMessaging);

/** Three days before the bookings, so reminders are not due yet. */
const now = new Date("2031-03-01T12:00:00Z");
const later = (minutes: number) => after(minutes, now);

let shop: TestShop;
beforeEach(async () => {
  shop = await createOpenShop();
  outbox.sent.length = 0;
  outbox.broken = false;
});
afterEach(() => shop.remove());
afterAll(async () => { await Promise.all([admin.end(), pool().end()]); });

const EMAIL = "alex@example.com";
async function book(time: string | Date, extra: Partial<OnlineBooking & { whatsapp?: undefined }> = {}, when = now) {
  const result = await bookOnline(shop.id, {
    serviceId: shop.service, barberId: shop.barbers[0], startsAt: typeof time === "string" ? at(time) : time,
    shownPence: 2200, name: "Alex Test", email: EMAIL, marketingWording: null,
    formKey: randomUUID(), address: randomUUID(), ...extra,
  }, when);
  if (!result.ok) throw new Error(result.error);
  return result.token;
}
const booking = async () => (await admin`select * from app.bookings where shop_id = ${shop.id} order by created_at desc limit 1`)[0]!;
const queue = () => admin<{ kind: string; status: string; send_after: Date }[]>`
  select kind, status, send_after from app.outbound_messages where shop_id = ${shop.id} order by created_at, kind`;
const waiting = async () => (await queue()).filter((row) => row.status === "queued").map((row) => row.kind);
const subjects = () => outbox.sent.map((message) => message.subject);
/** The private link inside an email, as the client would open it. */
const linkIn = (text: string | undefined, page = "b") => new RegExp(`/${page}/([\\w-]{43})`).exec(text ?? "")?.[1] ?? "";
const staff = () => ({ user_id: shop.owner, shop_id: shop.id, role: "owner", barber_id: null }) as Parameters<typeof markBooking>[0];

describe("booking emails", () => {
  it("confirms a booking to the client, with a link that opens it", async () => {
    await book("10:00");
    await deliverDue(shop.id, now);
    expect(outbox.sent).toMatchObject([{ to: EMAIL, subject: expect.stringMatching(/^Booked: Tuesday 4 March at 10:00/) }]);
    // Anyone can type someone else's email, so nothing they typed is sent to it.
    expect(JSON.stringify(outbox.sent)).not.toContain("Alex Test");
    const link = linkIn(outbox.sent[0]?.body);
    expect(await findBookingByLink(link, now)).toMatchObject({ starts_at: at("10:00"), can_change: true });
    // The link is nowhere in the database.
    const stored = JSON.stringify([
      await admin`select * from app.outbound_messages where shop_id = ${shop.id}`,
      await admin`select * from app.booking_links where shop_id = ${shop.id}`,
    ]);
    expect(stored).not.toContain(link);
  });

  it("sends each email once, even with several workers", async () => {
    await book("10:00");
    await Promise.all(Array.from({ length: 5 }, () => deliverDue(shop.id, now)));
    await deliverDue(shop.id, later(5));
    expect(outbox.sent).toHaveLength(1);
  });

  it("sends a reminder 24 hours before, and not earlier", async () => {
    const far = new Date("2031-03-11T10:00:00Z");
    await book(far);
    await deliverDue(shop.id, now);
    outbox.sent.length = 0;
    await deliverDue(shop.id, new Date("2031-03-10T09:59:59Z"));
    expect(outbox.sent).toHaveLength(0);
    await deliverDue(shop.id, new Date("2031-03-10T10:00:00Z"));
    expect(subjects()).toEqual([expect.stringMatching(/^Reminder: Tuesday 11 March at 10:00/)]);
  });

  it.each([
    ["forward", "2031-03-30T08:00:00Z", "2031-03-29T08:00:00Z", "Sunday 30 March at 09:00"],
    ["back", "2031-10-26T09:00:00Z", "2031-10-25T09:00:00Z", "Sunday 26 October at 09:00"],
  ])("sends the reminder at the right moment when the clocks go %s", async (_, start, due, shown) => {
    await admin`insert into app.bookings ${admin(bookingRow(shop, "09:00", "09:30", {
      starts_at: new Date(start), ends_at: new Date(new Date(start).getTime() + 1_800_000),
    }))}`;
    await admin`update app.outbound_messages set status = 'cancelled' where shop_id = ${shop.id} and kind = 'booking_confirmed'`;
    await deliverDue(shop.id, new Date(new Date(due).getTime() - 1000));
    expect(outbox.sent).toHaveLength(0);
    await deliverDue(shop.id, new Date(due));
    expect(subjects()).toEqual([expect.stringContaining(shown)]);
  });

  it("does not add a reminder to a booking made less than a day ahead", async () => {
    const soon = new Date(Date.now() + 5 * 3_600_000);
    await admin`insert into app.bookings ${admin(bookingRow(shop, "09:00", "09:30", {
      starts_at: soon, ends_at: new Date(soon.getTime() + 1_800_000),
    }))}`;
    expect(await waiting()).toEqual(["booking_confirmed"]);
  });

  it("tells the client when staff move or cancel, and drops the old reminder", async () => {
    await book("10:00");
    await deliverDue(shop.id, now);
    outbox.sent.length = 0;
    const { id } = await booking();
    await moveBooking(staff(), id, { barberId: shop.barbers[0], startsAt: at("14:00") }, now);
    expect(await waiting()).toEqual(["booking_moved", "booking_reminder"]);
    await deliverDue(shop.id, now);
    expect(subjects()).toEqual([expect.stringMatching(/^Changed: now Tuesday 4 March at 14:00/)]);

    await markBooking(staff(), id, "cancelled", now);
    expect(await waiting()).toEqual(["booking_cancelled"]);
    await deliverDue(shop.id, at("13:00"));
    expect(subjects()[1]).toMatch(/^Cancelled: Tuesday 4 March at 14:00/);
    expect(outbox.sent).toHaveLength(2);
  });

  it("sends only the newest news when a booking changes before an email goes", async () => {
    await book("10:00");
    const { id } = await booking();
    await moveBooking(staff(), id, { barberId: shop.barbers[0], startsAt: at("14:00") }, now);
    await moveBooking(staff(), id, { barberId: shop.barbers[0], startsAt: at("10:00") }, now);
    await deliverDue(shop.id, now);
    expect(subjects()).toEqual([expect.stringMatching(/^Changed: now Tuesday 4 March at 10:00/)]);
    // Moved away and back: still exactly one reminder.
    await deliverDue(shop.id, at("09:00"));
    expect(subjects().slice(1)).toEqual([expect.stringMatching(/^Reminder: Tuesday 4 March at 10:00/)]);
  });

  it("saves no email when the change itself fails", async () => {
    await expect(admin.begin(async (tx) => {
      await tx`insert into app.bookings ${tx(bookingRow(shop, "10:00", "10:30"))}`;
      throw new Error("undo");
    })).rejects.toThrow("undo");
    expect(await queue()).toEqual([]);
  });

  it("sends nothing to walk-ins", async () => {
    await admin`insert into app.bookings ${admin(bookingRow(shop, "10:00", "10:30", { client_id: null, source: "walk_in" }))}`;
    expect(await queue()).toEqual([]);
  });

  it("tries again when the provider is down, then gives up", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await book("10:00");
    outbox.broken = true;
    await deliverDue(shop.id, now);
    await deliverDue(shop.id, later(0.5));
    const [first] = await admin`select attempts, status from app.outbound_messages where shop_id = ${shop.id} and kind = 'booking_confirmed'`;
    expect(first).toEqual({ attempts: 1, status: "queued" });
    outbox.broken = false;
    await deliverDue(shop.id, later(2));
    expect(outbox.sent).toHaveLength(1);

    await admin`update app.outbound_messages set status = 'queued', attempts = 7 where shop_id = ${shop.id} and kind = 'booking_confirmed'`;
    outbox.broken = true;
    await deliverDue(shop.id, later(60));
    expect((await queue()).find((row) => row.kind === "booking_confirmed")?.status).toBe("failed");
    // Logs hold ids only.
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(EMAIL);
    vi.restoreAllMocks();
  });

  it("picks up an email whose worker died, but not one still being sent", async () => {
    await book("10:00");
    await admin`
      update app.outbound_messages set status = 'sending', attempts = 1, send_after = ${later(10)}
      where shop_id = ${shop.id} and kind = 'booking_confirmed'`;
    await deliverDue(shop.id, later(9));
    expect(outbox.sent).toHaveLength(0);
    await deliverDue(shop.id, later(10));
    expect(outbox.sent).toHaveLength(1);
  });

  it("does not get stuck when a booking is cancelled while its email is being written", async () => {
    await book("10:00");
    const { id } = await booking();
    let sending = Promise.resolve(0);
    await admin.begin(async (tx) => {
      // The same steps, in the same order, as a client cancelling.
      await tx`select 1 from app.bookings where id = ${id} for update`;
      sending = deliverDue(shop.id, now);
      sending.catch(() => {});
      await someoneIsWaiting();
      await tx`update app.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'client' where id = ${id}`;
    });
    await sending;
    await deliverDue(shop.id, now);
    expect(subjects().at(-1)).toMatch(/^Cancelled: /);
  });

  it("does not let one email that can't be written hold up the rest", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await admin`insert into app.outbound_messages ${admin({
      shop_id: shop.id, kind: "nonsense", to_address: EMAIL, dedupe_key: "nonsense", send_after: new Date("2020-01-01T00:00:00Z"),
    })}`;
    await book("10:00");
    await deliverDue(shop.id, now);
    expect(subjects()).toEqual([expect.stringMatching(/^Booked: /)]);
    vi.restoreAllMocks();
  });

  it("never lets a barber see the address, even for their own booking", async () => {
    await book("10:00");
    const { id } = await booking();
    const barber = { ...staff(), user_id: shop.barberUsers[0], role: "barber", barber_id: shop.barbers[0] } as Parameters<typeof markBooking>[0];
    expect(await markBooking(barber, id, "cancelled", now)).toMatchObject({ ok: true });
    expect(await waiting()).toEqual(["booking_cancelled"]);
    expect(await asStaff(shop.barberUsers[0], (tx) => tx`select 1 from app.outbound_messages`).catch((error: { code: string }) => error.code))
      .toSatisfy((seen) => seen === DENIED || (Array.isArray(seen) && seen.length === 0));
  });
});

describe("managing a booking from its link", () => {
  const start = () => booking().then((row) => row.starts_at as Date);
  const to = (time: string, extra = {}) => ({ barberId: shop.barbers[0], startsAt: at(time), shownPence: 2200, ...extra });

  it("moves the booking, and emails the change", async () => {
    const link = await book("10:00");
    expect(await moveByLink(link, to("14:00"), now)).toEqual({ ok: true });
    expect(await start()).toEqual(at("14:00"));
    expect(await waiting()).toEqual(["booking_moved", "booking_reminder"]);
    // Pressing it twice changes nothing more.
    expect(await moveByLink(link, to("14:00"), now)).toEqual({ ok: true });
    expect(await waiting()).toEqual(["booking_moved", "booking_reminder"]);
  });

  it("charges another barber's own price, but only once the client has seen it", async () => {
    const link = await book("10:00");
    const other = { barberId: shop.barbers[1] };
    expect(await moveByLink(link, to("14:00", other), now)).toEqual({ ok: false, error: "price_changed", pence: 2500 });
    expect(await start()).toEqual(at("10:00"));
    expect(await moveByLink(link, to("14:00", { ...other, shownPence: 2500 }), now)).toEqual({ ok: true });
    expect(await booking()).toMatchObject({ barber_id: shop.barbers[1], price_pence: 2500, ends_at: at("14:45") });
  });

  it("offers the next times when someone else has the slot", async () => {
    const link = await book("10:00");
    await book("14:00", { email: "other@example.com" });
    const result = await moveByLink(link, to("14:00"), now);
    expect(result).toMatchObject({ ok: false, error: "slot_taken" });
    expect(!result.ok && result.error === "slot_taken" && result.next[0]?.starts_at).toEqual(at("14:30"));
    expect(await moveByLink(link, to("20:00"), now)).toMatchObject({ ok: false, error: "slot_taken" });
  });

  it("gives a slot to one of two people moving to it at the same moment", async () => {
    const links = await Promise.all([book("10:00"), book("11:00", { email: "other@example.com" })]);
    const results = await Promise.all(links.map((link) => moveByLink(link, to("14:00"), now)));
    expect(results.filter((result) => result.ok)).toHaveLength(1);
  });

  it("cancels, once", async () => {
    const link = await book("10:00");
    expect(await cancelByLink(link, now)).toEqual({ ok: true });
    expect(await cancelByLink(link, now)).toEqual({ ok: true });
    expect(await booking()).toMatchObject({ status: "cancelled", cancelled_by: "client" });
    expect(await waiting()).toEqual(["booking_cancelled"]);
    expect(await moveByLink(link, to("14:00"), now)).toEqual({ ok: false, error: "not_open" });
  });

  it("changes nothing by being opened, however often", async () => {
    const link = await book("10:00");
    const before = JSON.stringify([await booking(), await queue()]);
    for (let look = 0; look < 5; look += 1) await findBookingByLink(link, now);
    expect(JSON.stringify([await booking(), await queue()])).toBe(before);
  });

  it("refuses changes inside the last 2 hours", async () => {
    const link = await book("10:00");
    const [early, late] = [at("08:00"), new Date(at("08:00").getTime() + 1000)];
    expect(await findBookingByLink(link, late)).toMatchObject({ can_change: false });
    expect(await cancelByLink(link, late)).toEqual({ ok: false, error: "too_late" });
    expect(await moveByLink(link, to("14:00"), late)).toEqual({ ok: false, error: "too_late" });
    expect(await booking()).toMatchObject({ status: "confirmed", starts_at: at("10:00") });
    expect(await cancelByLink(link, early)).toEqual({ ok: true });
  });

  it("refuses wrong and expired links, and opens only its own booking", async () => {
    const link = await book("10:00");
    const other = await book("11:00", { email: "other@example.com" });
    expect(await cancelByLink(`${link.slice(0, -1)}_`, now)).toEqual({ ok: false, error: "not_found" });
    expect(await cancelByLink(link, now)).toEqual({ ok: true });
    expect((await findBookingByLink(other, now))?.status).toBe("confirmed");
    await admin`update app.booking_links set expires_at = now() where shop_id = ${shop.id}`;
    for (const result of [await cancelByLink(other, now), await moveByLink(other, to("14:00"), now)]) {
      expect(result).toEqual({ ok: false, error: "not_found" });
    }
    expect(await findBookingByLink(other, now)).toBeNull();
  });

  it("limits how often one booking can be changed, because each change sends an email", async () => {
    const link = await book("10:00");
    for (let turn = 0; turn < 10; turn += 1) {
      expect(await moveByLink(link, to(turn % 2 ? "10:00" : "14:00"), now)).toEqual({ ok: true });
    }
    expect(await cancelByLink(link, now)).toEqual({ ok: false, error: "too_many" });
  });

  it("does not let a visitor call the shared change step directly", async () => {
    await book("10:00");
    const { id } = await booking();
    const attempt = await failure(() => pool().begin(async (tx) => {
      await tx`set local role shop_visitor`;
      await tx`select app.apply_client_change(${id}, now(), null, null, null, null)`;
    }));
    expect(attempt?.code).toBe(DENIED);
  });
});

describe("marketing choice", () => {
  const consents = () => admin`
    select granted, source from app.consent_records where shop_id = ${shop.id} order by position`;

  it("can only be made from the emailed link, not the one shown after booking", async () => {
    const onScreen = await book("10:00", { marketingWording: "Yes please" });
    expect((await findBookingByLink(onScreen, now))?.marketing).toBeNull();
    const before = (await consents()).length;
    expect(await setMarketing(onScreen, true, "Yes please", now)).toEqual({ ok: false, error: "not_found" });
    expect(await consents()).toHaveLength(before);
    await deliverDue(shop.id, now);
    const emailed = linkIn(outbox.sent[0]?.body);
    expect((await findBookingByLink(emailed, now))?.marketing).toBeTypeOf("boolean");
  });

  it("goes on and off straight away, and keeps a record of each", async () => {
    await book("10:00");
    await deliverDue(shop.id, now);
    const link = linkIn(outbox.sent[0]?.body);
    expect((await findBookingByLink(link, now))?.marketing).toBe(false);
    await setMarketing(link, true, "Yes please", now);
    expect((await findBookingByLink(link, now))?.marketing).toBe(true);
    await setMarketing(link, false, "Yes please", now);
    expect((await findBookingByLink(link, now))?.marketing).toBe(false);
    expect((await consents()).map((row) => row.granted)).toEqual([true, false]);
  });
});
