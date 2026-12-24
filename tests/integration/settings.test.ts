import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { authAdmin } from "@/auth/admin";
import type { DayHours } from "@/core/hours";
import { minutesOf } from "@/core/time";
import { pool } from "@/db/connection";
import { asStaff, asVisitor } from "@/db/context";
import { addBarber, getBarber, listBarbers, saveBarberServices, updateBarber } from "@/services/barbers";
import { saveHours } from "@/services/hours";
import { inviteBarber, removeBarberLogin } from "@/services/logins";
import { listServices, saveService } from "@/services/menu";
import { getShopSettings, updateShopSettings, type StaffScope } from "@/services/shop";
import { getMembership } from "@/services/staff";
import { addClosure, addTimeOff, listClosures, listTimeOff, removeClosure, removeTimeOff } from "@/services/time-off";
import { admin, at, bookingRow, createShop, DENIED, failure, type TestShop } from "./fixtures";

const TUESDAY = "2031-03-04";
const now = new Date("2031-03-03T12:00:00Z");
const wholeDay = { from: TUESDAY, to: TUESDAY, part: null, reason: "" };
const haircut = { name: "Haircut", description: "", duration_minutes: 30, price_pence: 2200, active: true };

let shop: TestShop;
let owner: StaffScope;
beforeEach(async () => {
  shop = await createShop();
  owner = { user_id: shop.owner, shop_id: shop.id };
});
afterEach(() => shop.remove());
afterAll(async () => { await Promise.all([admin.end(), pool().end()]); });

const week = (start: string, end: string): DayHours[] => [
  { weekday: 2, work: [{ start: minutesOf(start), end: minutesOf(end) }], breaks: [] },
];

/** What everyone except the owner should get: refused, or nothing found. */
async function expectNoEffect(work: () => Promise<unknown>) {
  let outcome: unknown;
  const error = await failure(async () => { outcome = await work(); }).catch(() => ({ code: DENIED }));
  if (error) expect(error.code).toBe(DENIED);
  else expect(outcome).toMatchObject({ ok: false });
}

async function snapshot(id: string) {
  const parts = await Promise.all(
    ["shops", "barbers", "services", "barber_services", "working_hours", "time_off", "shop_members"].map(
      (table) => admin`select to_jsonb(t) as row from app.${admin(table)} t
        where ${admin(table === "shops" ? "id" : "shop_id")} = ${id} order by id`,
    ),
  );
  return JSON.stringify(parts);
}

describe("only the owner can change a shop", () => {
  it.each(["a barber in the shop", "the owner of another shop"])("%s changes nothing", async (who) => {
    const other = await createShop();
    await admin`insert into app.time_off ${admin([
      { shop_id: shop.id, barber_id: shop.barbers[0], starts_at: at("09:00"), ends_at: at("10:00"), group_id: null },
      { shop_id: shop.id, barber_id: shop.barbers[1], starts_at: at("09:00"), ends_at: at("10:00"), group_id: shop.id },
    ])}`;
    const [mine] = await admin<{ id: string }[]>`
      select id from app.time_off where shop_id = ${shop.id} and group_id is null`;
    const intruder = {
      user_id: who.startsWith("a barber") ? shop.barberUsers[0] : other.owner, shop_id: shop.id,
    };
    const before = await snapshot(shop.id);

    const attempts: (() => Promise<unknown>)[] = [
      () => updateShopSettings(intruder, { name: "Mine", address: "", booking_notice_minutes: 0, booking_window_days: 1 }),
      () => saveService(intruder, null, { ...haircut, name: "Free" }),
      () => saveService(intruder, shop.service, { ...haircut, price_pence: 0 }),
      () => addBarber(intruder, "Extra"),
      () => updateBarber(intruder, shop.barbers[0], { display_name: "Changed", active: false }, now),
      () => saveBarberServices(intruder, shop.barbers[0], [{ service_id: shop.service, price_pence: 0, duration_minutes: null }]),
      () => saveHours(intruder, shop.barbers[0], week("00:00", "23:00"), now),
      () => addTimeOff(intruder, shop.barbers[0], wholeDay, now),
      () => addClosure(intruder, wholeDay, now),
      () => removeTimeOff(intruder, mine?.id ?? ""),
      () => removeClosure(intruder, shop.id),
      () => inviteBarber(intruder, shop.barbers[1], `${randomUUID()}@example.com`),
      () => removeBarberLogin(intruder, shop.barbers[1]),
    ];
    for (const attempt of attempts) await expectNoEffect(attempt);
    expect(await snapshot(shop.id)).toBe(before);
    expect(await admin`select 1 from app.audit_log where shop_id = ${shop.id}`).toHaveLength(0);
    await other.remove();
  });

  it("cannot use an owner's own rights on another shop's barber or service", async () => {
    const other = await createShop();
    const before = await snapshot(other.id);
    for (const attempt of [
      () => updateBarber(owner, other.barbers[0], { display_name: "Changed", active: true }, now),
      () => saveBarberServices(owner, shop.barbers[0], [{ service_id: other.service, price_pence: null, duration_minutes: null }]),
      () => saveHours(owner, other.barbers[0], week("09:00", "17:00"), now),
      () => addTimeOff(owner, other.barbers[0], wholeDay, now),
      () => removeBarberLogin(owner, other.barbers[0]),
    ]) await expectNoEffect(attempt);
    expect(await snapshot(other.id)).toBe(before);
    expect(await getBarber(owner, other.barbers[0])).toBeNull();
    await other.remove();
  });

  it("gives visitors no way to run the login functions", async () => {
    for (const call of ["app.barber_logins()", `app.remove_barber_login('${shop.barbers[0]}')`]) {
      const error = await failure(() => asVisitor(shop.id, (tx) => tx`select ${tx.unsafe(call)}`));
      expect(error?.code).toBe(DENIED);
    }
  });
});

describe("shop details and services", () => {
  it("saves shop details and records who did it", async () => {
    const input = { name: "New name", address: "1 Test Road", booking_notice_minutes: 30, booking_window_days: 14 };
    await updateShopSettings(owner, input);
    expect(await getShopSettings(owner)).toMatchObject(input);
    const [entry] = await admin`select action, actor_id from app.audit_log where shop_id = ${shop.id}`;
    expect(entry).toEqual({ action: "shop.updated", actor_id: shop.owner });
  });

  it("adds a service for every barber, and refuses a second with the same name", async () => {
    const added = await saveService(owner, null, { ...haircut, name: "Beard trim" });
    expect(added.ok).toBe(true);
    expect((await listServices(owner)).find((service) => service.name === "Beard trim")?.barber_count).toBe(2);
    expect(await saveService(owner, null, { ...haircut, name: "BEARD TRIM" })).toEqual({ ok: false, error: "name_taken" });
  });

  it("does not reprice bookings already made", async () => {
    await admin`insert into app.bookings ${admin(bookingRow(shop, "09:00", "09:30"))}`;
    await saveService(owner, shop.service, { ...haircut, price_pence: 5000, duration_minutes: 60 });
    const [booking] = await admin`select price_pence, ends_at from app.bookings where shop_id = ${shop.id}`;
    expect(booking).toEqual({ price_pence: 2200, ends_at: at("09:30") });
  });

  it("keeps a hidden service's settings when a barber's list is saved", async () => {
    const hidden = await saveService(owner, null, { ...haircut, name: "Shave" });
    if (!hidden.ok) throw new Error(hidden.error);
    await admin`update app.barber_services set price_pence = 999 where service_id = ${hidden.id}`;
    await saveService(owner, hidden.id, { ...haircut, name: "Shave", active: false });
    await saveBarberServices(owner, shop.barbers[0], [{ service_id: shop.service, price_pence: 2500, duration_minutes: null }]);
    const rows = await admin`
      select price_pence from app.barber_services where barber_id = ${shop.barbers[0]} order by price_pence`;
    expect(rows.map((row) => row.price_pence)).toEqual([999, 2500]);
  });
});

describe("hours", () => {
  it("replaces the week and counts bookings left outside it", async () => {
    await admin`insert into app.bookings ${admin([bookingRow(shop, "09:00", "09:30"), bookingRow(shop, "11:00", "11:30")])}`;
    expect(await saveHours(owner, shop.barbers[0], week("09:00", "17:00"), now)).toEqual({ ok: true, outside: 0 });
    expect(await saveHours(owner, shop.barbers[0], week("10:00", "17:00"), now)).toEqual({ ok: true, outside: 1 });
    expect((await getBarber(owner, shop.barbers[0]))?.week).toEqual(week("10:00", "17:00"));
    expect(await saveHours(owner, shop.barbers[0], [], now)).toEqual({ ok: true, outside: 2 });
  });

  it("refuses hours that make no sense and keeps the old ones", async () => {
    await saveHours(owner, shop.barbers[0], week("09:00", "17:00"), now);
    expect(await saveHours(owner, shop.barbers[0], week("17:00", "09:00"), now)).toEqual({ ok: false, error: "invalid" });
    expect((await getBarber(owner, shop.barbers[0]))?.week).toEqual(week("09:00", "17:00"));
  });
});

describe("time off and closures", () => {
  it("names the bookings in the way and saves nothing", async () => {
    await admin`insert into app.bookings ${admin(bookingRow(shop, "09:00", "09:30"))}`;
    const result = await addTimeOff(owner, shop.barbers[0], wholeDay, now);
    expect(result).toMatchObject({ ok: false, error: "has_bookings", bookings: [{ name_on_booking: "Test Client" }] });
    expect(await listTimeOff(owner, shop.barbers[0])).toHaveLength(0);
    // A closure is all or nothing, though the second barber is free.
    expect(await addClosure(owner, wholeDay, now)).toMatchObject({ ok: false, error: "has_bookings" });
    expect(await admin`select 1 from app.time_off where shop_id = ${shop.id}`).toHaveLength(0);
  });

  it("covers whole local days across a clock change", async () => {
    expect(await addTimeOff(owner, shop.barbers[0], { ...wholeDay, from: "2031-03-30", to: "2031-03-30" }, now)).toEqual({ ok: true });
    const [off] = await listTimeOff(owner, shop.barbers[0]);
    expect(off).toMatchObject({
      starts_at: new Date("2031-03-30T00:00:00Z"), ends_at: new Date("2031-03-30T23:00:00Z"), // 23 hours
    });
  });

  it("starts from now when it begins today, so finished haircuts do not block it", async () => {
    await admin`insert into app.bookings ${admin(bookingRow(shop, "09:00", "09:30", { status: "completed" }))}`;
    expect(await addTimeOff(owner, shop.barbers[0], wholeDay, at("12:00"))).toEqual({ ok: true });
    expect(await addTimeOff(owner, shop.barbers[0], wholeDay, at("23:59"))).toEqual({ ok: true });
    expect(await addTimeOff(owner, shop.barbers[0], { ...wholeDay, from: "2031-03-03", to: "2031-03-03" }, at("12:00")))
      .toEqual({ ok: false, error: "in_the_past" });
  });

  it("closes the shop for everyone, including a barber added later, and reopens it", async () => {
    expect(await addClosure(owner, { ...wholeDay, reason: "Boxing Day" }, now)).toEqual({ ok: true });
    const added = await addBarber(owner, "New barber");
    if (!added.ok) throw new Error(added.error);
    expect(await listTimeOff(owner, added.id)).toMatchObject([{ reason: "Boxing Day", is_closure: true }]);
    const [closure] = await listClosures(owner);
    const [single] = await listTimeOff(owner, added.id);
    expect(await removeTimeOff(owner, single?.id ?? "")).toEqual({ ok: false, error: "not_found" });
    expect(await removeClosure(owner, closure?.group_id ?? "")).toEqual({ ok: true });
    expect(await admin`select 1 from app.time_off where shop_id = ${shop.id}`).toHaveLength(0);
  });
});

describe("barbers", () => {
  it("adds a barber who offers everything but cannot be booked yet", async () => {
    const added = await addBarber(owner, "New barber");
    if (!added.ok) throw new Error(added.error);
    expect((await listBarbers(owner)).find((barber) => barber.id === added.id))
      .toMatchObject({ service_count: 1, days_worked: 0, login: null });
    expect(await addBarber(owner, "new BARBER")).toEqual({ ok: false, error: "name_taken" });
  });

  it("keeps bookings when a barber is turned off, and says how many", async () => {
    await admin`insert into app.bookings ${admin(bookingRow(shop, "09:00", "09:30"))}`;
    expect(await updateBarber(owner, shop.barbers[0], { display_name: "Barber 1", active: false }, now))
      .toEqual({ ok: true, upcoming: 1 });
    expect(await admin`select 1 from app.bookings where shop_id = ${shop.id} and status = 'confirmed'`).toHaveLength(1);
  });
});

describe("barber logins", () => {
  const emails: string[] = [];
  const newEmail = () => { const email = `${randomUUID()}@example.com`; emails.push(email); return email; };
  afterEach(async () => { await admin`delete from auth.users where email in ${admin(["", ...emails])}`; });

  it("ends access at once and deletes the login when it is removed", async () => {
    // A real login, because Supabase Auth has to find it to delete it.
    const { data } = await authAdmin().createUser({ email: newEmail(), email_confirm: true });
    const user = data.user?.id ?? "";
    await admin`update app.shop_members set user_id = ${user} where barber_id = ${shop.barbers[0]}`;
    expect(await getMembership(user)).not.toBeNull();
    expect(await removeBarberLogin(owner, shop.barbers[0])).toEqual({ ok: true });
    expect(await getMembership(user)).toBeNull();
    expect(await asStaff(user, (tx) => tx`select 1 from app.barbers`)).toHaveLength(0);
    expect(await admin`select 1 from auth.users where id = ${user}`).toHaveLength(0);
    expect(await removeBarberLogin(owner, shop.barbers[0])).toEqual({ ok: false, error: "not_found" });
  });

  it("invites, sends again, and never swaps one login for another", async () => {
    await removeBarberLogin(owner, shop.barbers[0]);
    const email = newEmail();
    expect(await inviteBarber(owner, shop.barbers[0], email)).toEqual({ ok: true });
    expect((await getBarber(owner, shop.barbers[0]))?.login).toEqual({ email, accepted: false });
    await new Promise((resolve) => setTimeout(resolve, 1100)); // one email a second per person
    expect(await inviteBarber(owner, shop.barbers[0], email)).toEqual({ ok: true });
    expect(await inviteBarber(owner, shop.barbers[0], newEmail())).toEqual({ ok: false, error: "has_login" });
  });

  it("cannot take over a login that belongs to another shop", async () => {
    const other = await createShop();
    await removeBarberLogin(owner, shop.barbers[0]);
    const add = () => asStaff(shop.owner, (tx) => tx`select app.add_barber_login(${shop.barbers[0]}, ${other.owner}) as added`);
    expect((await add())[0]).toEqual({ added: false });
    expect((await getMembership(other.owner))?.shop_id).toBe(other.id);

    const email = newEmail();
    const { error } = await authAdmin().createUser({ email, email_confirm: true });
    expect(error).toBeNull();
    expect(await inviteBarber(owner, shop.barbers[0], email)).toEqual({ ok: false, error: "email_in_use" });
    await other.remove();
  });

  it("shows an owner only their own shop's logins", async () => {
    const other = await createShop();
    const seen = await asStaff(shop.owner, (tx) => tx<{ barber_id: string }[]>`select barber_id from app.barber_logins()`);
    expect(seen.map((row) => row.barber_id).sort()).toEqual([...shop.barbers].sort());
    expect(await asStaff(shop.barberUsers[0], (tx) => tx`select * from app.barber_logins()`)).toHaveLength(0);
    await other.remove();
  });
});
