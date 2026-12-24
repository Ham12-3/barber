import "server-only";
import type { TransactionSql } from "postgres";
import { isClash, ownDiary } from "@/calendar/own-diary";
import type { MoveAnswer, StatusAnswer } from "@/calendar/port";
import { isWithinHours } from "@/core/hours";
import { londonDate } from "@/core/time";
import { asStaff } from "@/db/context";
import type { Database } from "@/db/types";
import { auditStaff } from "./audit";
import { readWeeks } from "./hours";
import type { Result } from "./result";
import type { StaffScope } from "./shop";

/**
 * Bookings made or changed by staff. A barber can only touch their own chair
 * and an owner any chair in their shop. The database enforces both.
 */

type Failure = { ok: false; error: "not_found" | "not_offered" | "outside_hours" | "slot_taken" };

export type StaffBooking = {
  serviceId: string;
  barberId: string;
  name: string;
  email: string | null;
  startsAt: Date;
};

/** Takes a booking by phone or in person. Must be inside working hours. */
export async function bookForClient(
  staff: StaffScope, input: StaffBooking, now: Date,
): Promise<{ ok: true; id: string } | Failure | { ok: false; error: "in_the_past" }> {
  if (input.startsAt < now) return { ok: false, error: "in_the_past" };
  return orClash(() => asStaff(staff.user_id, async (tx) => {
    if (!(await lockBarbers(tx, [input.barberId]))) return { ok: false, error: "not_found" };
    const offer = await offering(tx, staff.shop_id, input.serviceId, input.barberId);
    if (!offer) return { ok: false, error: "not_offered" };
    const endsAt = new Date(input.startsAt.getTime() + offer.minutes * 60_000);
    const weeks = await readWeeks(tx, [input.barberId]);
    if (!isWithinHours(input.startsAt, endsAt, weeks.get(input.barberId) ?? [])) {
      return { ok: false, error: "outside_hours" };
    }
    const clientId = input.email
      ? (await tx<{ id: string }[]>`
          select app.client_for_staff_booking(${staff.shop_id}, ${input.name}, ${input.email}) as id`)[0]?.id ?? null
      : null;
    return save(tx, staff, {
      barber_id: input.barberId, service_id: input.serviceId, client_id: clientId, name_on_booking: input.name,
      starts_at: input.startsAt, ends_at: endsAt, price_pence: offer.pence, source: "staff",
    });
  }));
}

/**
 * Someone sitting down now. Opening hours and breaks are not checked, because
 * the barber has chosen to do it. The next booking and time off still are.
 */
export async function addWalkIn(
  staff: StaffScope, input: Pick<StaffBooking, "serviceId" | "barberId" | "name">, now: Date,
): Promise<{ ok: true; id: string } | Failure> {
  return orClash(() => asStaff(staff.user_id, async (tx) => {
    if (!(await lockBarbers(tx, [input.barberId]))) return { ok: false, error: "not_found" };
    const offer = await offering(tx, staff.shop_id, input.serviceId, input.barberId);
    if (!offer) return { ok: false, error: "not_offered" };
    // Ends on the minute, so starting at 14:30:20 still fits before 15:00.
    const minute = Math.floor(now.getTime() / 60_000);
    return save(tx, staff, {
      barber_id: input.barberId, service_id: input.serviceId, client_id: null, name_on_booking: input.name,
      starts_at: now, ends_at: new Date((minute + offer.minutes) * 60_000), price_pence: offer.pence, source: "walk_in",
    });
  }));
}

/** Changes the time, the barber or both. The length and price stay as agreed. */
export async function moveBooking(
  staff: StaffScope, bookingId: string, to: { barberId: string; startsAt: Date }, now: Date,
): Promise<{ ok: true } | Failure | { ok: false; error: "in_the_past" | "not_open" }> {
  if (to.startsAt < now) return { ok: false, error: "in_the_past" };
  return orClash(() => asStaff(staff.user_id, async (tx) => {
    const read = () => tx<{ barber_id: string; service_id: string; starts_at: Date; ends_at: Date }[]>`
      select barber_id, service_id, starts_at, ends_at from app.bookings
      where id = ${bookingId} and shop_id = ${staff.shop_id}`;
    const [before] = await read();
    if (!before || !(await lockBarbers(tx, [before.barber_id, to.barberId]))) return { ok: false, error: "not_found" };
    // Read again now that nobody else can change it.
    const [booking] = await read();
    if (!booking || booking.barber_id !== before.barber_id) return { ok: false, error: "not_found" };
    if (booking.barber_id !== to.barberId
      && !(await offering(tx, staff.shop_id, booking.service_id, to.barberId))) {
      return { ok: false, error: "not_offered" };
    }
    const endsAt = new Date(to.startsAt.getTime() + booking.ends_at.getTime() - booking.starts_at.getTime());
    const weeks = await readWeeks(tx, [to.barberId]);
    if (!isWithinHours(to.startsAt, endsAt, weeks.get(to.barberId) ?? [])) return { ok: false, error: "outside_hours" };
    const answer: MoveAnswer = await ownDiary(tx).move(bookingId, {
      barber_id: to.barberId, starts_at: to.startsAt, ends_at: endsAt,
    });
    if (answer !== "ok") return { ok: false, error: answer };
    await audit(tx, staff, "booking.moved", bookingId);
    return { ok: true };
  }));
}

export type Mark = Database["app"]["Enums"]["booking_status"];

/** Marks a booking done, no-show or cancelled. "confirmed" undoes the first two. */
export async function markBooking(
  staff: StaffScope, bookingId: string, status: Mark, now: Date,
): Promise<Result<object, Exclude<StatusAnswer, "ok"> | "slot_taken">> {
  return orClash(() => asStaff(staff.user_id, async (tx) => {
    const answer = await ownDiary(tx).setStatus(bookingId, status, now);
    if (answer !== "ok") return { ok: false, error: answer };
    await audit(tx, staff, `booking.${status}`, bookingId);
    return { ok: true };
  }));
}

export type BookingDetail = {
  id: string;
  barber_id: string;
  barber_name: string;
  service_id: string;
  service_name: string;
  starts_at: Date;
  ends_at: Date;
  status: Mark;
  price_pence: number;
  name_on_booking: string;
  source: Database["app"]["Enums"]["booking_source"];
  /** Always null for a barber, because the database hides client records. */
  client_email: string | null;
  /** Whether changes are emailed. Safe for a barber to know. */
  has_client: boolean;
};

export async function getBooking(staff: StaffScope, bookingId: string): Promise<BookingDetail | null> {
  const [booking] = await asStaff(staff.user_id, (tx) => tx<BookingDetail[]>`
    select b.id, b.barber_id, br.display_name as barber_name, b.service_id, s.name as service_name,
           b.starts_at, b.ends_at, b.status, b.price_pence, b.name_on_booking, b.source, c.email as client_email,
           b.client_id is not null as has_client
    from app.bookings b
    join app.barbers br on br.id = b.barber_id
    join app.services s on s.id = b.service_id
    left join app.clients c on c.id = b.client_id
    where b.id = ${bookingId} and b.shop_id = ${staff.shop_id}`);
  return booking ?? null;
}

/** When the barber's next booking starts today, to explain why a walk-in won't fit. */
export async function nextBookingToday(staff: StaffScope, barberId: string, now: Date): Promise<Date | null> {
  const rows = await asStaff(staff.user_id, (tx) => ownDiary(tx).bookingsBetween([barberId], now));
  const next = rows.find((row) => row.starts_at > now);
  return next && londonDate(next.starts_at) === londonDate(now) ? next.starts_at : null;
}

/** Locks the barbers, or says this person does not manage all of them. */
async function lockBarbers(tx: TransactionSql, ids: string[]): Promise<boolean> {
  const [row] = await tx<{ allowed: boolean }[]>`select app.lock_barbers(${ids}::uuid[]) as allowed`;
  return row?.allowed === true;
}

async function offering(tx: TransactionSql, shopId: string, serviceId: string, barberId: string) {
  const [row] = await tx<{ minutes: number; pence: number }[]>`
    select coalesce(bs.duration_minutes, s.duration_minutes) as minutes,
           coalesce(bs.price_pence, s.price_pence) as pence
    from app.barber_services bs
    join app.barbers b on b.id = bs.barber_id
    join app.services s on s.id = bs.service_id
    where bs.shop_id = ${shopId} and bs.service_id = ${serviceId} and bs.barber_id = ${barberId}
      and s.active and b.active`;
  return row ?? null;
}

async function save(
  tx: TransactionSql, staff: StaffScope, booking: Omit<Parameters<ReturnType<typeof ownDiary>["add"]>[0], "shop_id">,
): Promise<{ ok: true; id: string }> {
  const id = await ownDiary(tx).add({ ...booking, shop_id: staff.shop_id });
  await audit(tx, staff, "booking.created", id);
  return { ok: true, id };
}

const audit = (tx: TransactionSql, staff: StaffScope, action: string, id: string) =>
  auditStaff(tx, { shopId: staff.shop_id, userId: staff.user_id, action, target: { type: "booking", id } });

/** A clash ends the transaction, so it is caught out here. */
async function orClash<T>(work: () => Promise<T>): Promise<T | { ok: false; error: "slot_taken" }> {
  try {
    return await work();
  } catch (error) {
    if (isClash(error)) return { ok: false, error: "slot_taken" };
    throw error;
  }
}
