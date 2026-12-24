import "server-only";
import type { TransactionSql } from "postgres";
import { ownDiary } from "@/calendar/own-diary";
import { hoursProblem, isWithinHours, type DayHours } from "@/core/hours";
import { clockOf } from "@/core/time";
import { asStaff } from "@/db/context";
import { auditStaff } from "./audit";
import type { Result } from "./result";
import type { StaffScope } from "./shop";

/** The working week of each barber. Days off are left out. */
export async function readWeeks(tx: TransactionSql, barberIds: string[]): Promise<Map<string, DayHours[]>> {
  const weeks = new Map<string, DayHours[]>(barberIds.map((id) => [id, []]));
  if (barberIds.length === 0) return weeks;
  const rows = await tx<
    { barber_id: string; weekday: number; kind: "work" | "break"; start: number; end: number }[]
  >`
    select barber_id, weekday, kind,
           (extract(epoch from start_time) / 60)::integer as start,
           (extract(epoch from end_time) / 60)::integer as "end"
    from app.working_hours where barber_id in ${tx(barberIds)}
    order by weekday, start_time`;
  for (const { barber_id, weekday, kind, start, end } of rows) {
    const week = weeks.get(barber_id);
    if (!week) continue;
    let day = week.find((item) => item.weekday === weekday);
    if (!day) week.push((day = { weekday, work: [], breaks: [] }));
    (kind === "work" ? day.work : day.breaks).push({ start, end });
  }
  return weeks;
}

/**
 * Replaces a barber's week. Bookings already made are kept, so the answer says
 * how many now fall outside the new hours.
 */
export async function saveHours(
  staff: StaffScope,
  barberId: string,
  week: DayHours[],
  now: Date,
): Promise<Result<{ outside: number }, "not_found" | "invalid">> {
  if (week.some((day) => hoursProblem(day))) return { ok: false, error: "invalid" };
  return asStaff(staff.user_id, async (tx) => {
    // Bookings lock the same row, so none can slip in on the old hours.
    const [barber] = await tx`
      select 1 from app.barbers where id = ${barberId} and shop_id = ${staff.shop_id} for update`;
    if (!barber) return { ok: false, error: "not_found" };

    await tx`delete from app.working_hours where barber_id = ${barberId}`;
    const rows = week.flatMap((day) => [
      ...day.work.map((span) => ({ ...span, kind: "work" })),
      ...day.breaks.map((span) => ({ ...span, kind: "break" })),
    ].map((span) => ({
      shop_id: staff.shop_id, barber_id: barberId, weekday: day.weekday, kind: span.kind,
      start_time: clockOf(span.start), end_time: clockOf(span.end),
    })));
    if (rows.length > 0) await tx`insert into app.working_hours ${tx(rows)}`;

    await auditStaff(tx, {
      shopId: staff.shop_id, userId: staff.user_id, action: "barber.hours_updated",
      target: { type: "barber", id: barberId },
    });
    const upcoming = await ownDiary(tx).bookingsBetween([barberId], now);
    const outside = upcoming.filter((item) => !isWithinHours(item.starts_at, item.ends_at, week)).length;
    return { ok: true, outside };
  });
}
