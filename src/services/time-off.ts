import "server-only";
import { randomUUID } from "node:crypto";
import { isClash, ownDiary } from "@/calendar/own-diary";
import type { DiaryEntry } from "@/calendar/port";
import { addDays, londonDate, londonInstant } from "@/core/time";
import { asStaff } from "@/db/context";
import { auditStaff } from "./audit";
import type { Result } from "./result";
import type { StaffScope } from "./shop";

/** Whole days, or part of one day when both times are given. Minutes are local. */
export type TimeOffInput = {
  from: string;
  to: string;
  part: { start: number; end: number } | null;
  reason: string;
};

export type TimeOff = { id: string; starts_at: Date; ends_at: Date; reason: string; is_closure: boolean };
export type Closure = { group_id: string; starts_at: Date; ends_at: Date; reason: string };

type Added =
  | Result<object, "not_found" | "in_the_past" | "too_long">
  /** Nothing was saved. These bookings need moving or cancelling first. */
  | { ok: false; error: "has_bookings"; bookings: DiaryEntry[] };

const LONGEST_DAYS = 366;

export async function listTimeOff(staff: StaffScope, barberId: string): Promise<TimeOff[]> {
  return asStaff(
    staff.user_id,
    (tx) => tx<TimeOff[]>`
      select id, starts_at, ends_at, reason, group_id is not null as is_closure
      from app.time_off
      where shop_id = ${staff.shop_id} and barber_id = ${barberId} and ends_at > now()
      order by starts_at`,
  );
}

export async function listClosures(staff: StaffScope): Promise<Closure[]> {
  return asStaff(
    staff.user_id,
    (tx) => tx<Closure[]>`
      select group_id, min(starts_at) as starts_at, max(ends_at) as ends_at, min(reason) as reason
      from app.time_off
      where shop_id = ${staff.shop_id} and group_id is not null and ends_at > now()
      group by group_id order by 2`,
  );
}

export async function addTimeOff(staff: StaffScope, barberId: string, input: TimeOffInput, now: Date) {
  return add(staff, barberId, input, now);
}

/** Closes the whole shop: time off for every barber, saved together or not at all. */
export async function addClosure(staff: StaffScope, input: Omit<TimeOffInput, "part">, now: Date) {
  return add(staff, null, { ...input, part: null }, now);
}

async function add(staff: StaffScope, barberId: string | null, input: TimeOffInput, now: Date): Promise<Added> {
  const { from, to, part, reason } = input;
  if (from < londonDate(now)) return { ok: false, error: "in_the_past" };
  if (to > addDays(from, LONGEST_DAYS)) return { ok: false, error: "too_long" };
  const opens = londonInstant(from, part?.start ?? 0);
  const ends = part ? londonInstant(from, part.end) : londonInstant(addDays(to, 1), 0);
  // "Today" means the rest of today, so this morning's haircuts are not a clash.
  const starts = opens < now ? now : opens;
  if (ends <= starts) return { ok: false, error: "in_the_past" };

  const barbers = await asStaff(staff.user_id, async (tx) => {
    const rows = await tx<{ id: string }[]>`
      select id from app.barbers
      where shop_id = ${staff.shop_id} ${barberId ? tx`and id = ${barberId}` : tx``} order by id`;
    return rows.map((row) => row.id);
  });
  if (barbers.length === 0) return { ok: false, error: "not_found" };

  try {
    await asStaff(staff.user_id, async (tx) => {
      const group = barberId ? null : randomUUID();
      // A slot held for the waitlist gives way. A booking never does.
      await tx`
        update app.slot_offers set status = 'withdrawn'
        where shop_id = ${staff.shop_id} and barber_id in ${tx(barbers)} and status = 'open'
          and starts_at < ${ends} and ends_at > ${starts}`;
      await tx`insert into app.time_off ${tx(
        barbers.map((id) => ({
          shop_id: staff.shop_id, barber_id: id, starts_at: starts, ends_at: ends, reason, group_id: group,
        })),
      )}`;
      await auditStaff(tx, {
        shopId: staff.shop_id, userId: staff.user_id,
        action: barberId ? "barber.time_off_added" : "shop.closure_added",
        ...(barberId ? { target: { type: "barber", id: barberId } } : {}),
      });
    });
    return { ok: true };
  } catch (error) {
    // Postgres itself refuses time off over a booking, so this cannot be raced.
    if (!isClash(error)) throw error;
    const bookings = await asStaff(staff.user_id, (tx) => ownDiary(tx).bookingsBetween(barbers, starts, ends));
    return { ok: false, error: "has_bookings", bookings };
  }
}

export async function removeTimeOff(staff: StaffScope, id: string): Promise<Result<object, "not_found">> {
  return asStaff(staff.user_id, async (tx) => {
    const [gone] = await tx<{ barber_id: string }[]>`
      delete from app.time_off where id = ${id} and shop_id = ${staff.shop_id} and group_id is null
      returning barber_id`;
    if (!gone) return { ok: false, error: "not_found" };
    await auditStaff(tx, {
      shopId: staff.shop_id, userId: staff.user_id, action: "barber.time_off_removed",
      target: { type: "barber", id: gone.barber_id },
    });
    return { ok: true };
  });
}

export async function removeClosure(staff: StaffScope, groupId: string): Promise<Result<object, "not_found">> {
  return asStaff(staff.user_id, async (tx) => {
    const gone = await tx`
      delete from app.time_off where group_id = ${groupId} and shop_id = ${staff.shop_id} returning id`;
    if (gone.length === 0) return { ok: false, error: "not_found" };
    await auditStaff(tx, { shopId: staff.shop_id, userId: staff.user_id, action: "shop.closure_removed" });
    return { ok: true };
  });
}
