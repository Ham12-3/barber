import "server-only";
import type { TransactionSql } from "postgres";
import { ownDiary } from "@/calendar/own-diary";
import { freeStarts, shareBetweenBarbers, type Slot } from "@/core/availability";
import { addDays, londonDate, londonInstant } from "@/core/time";
import { asVisitor } from "@/db/context";
import { readWeeks } from "./hours";
import type { Result } from "./result";

export type AvailabilityQuery = {
  serviceId: string;
  /** Null means any barber. */
  barberId: string | null;
  from: string;
  days: number;
  /** Staff may book at short notice and as far ahead as they like. */
  forStaff?: boolean;
  /** Moving this appointment: it keeps its length, and its own time counts as free. */
  moving?: { barber_id: string; starts_at: Date; ends_at: Date };
};
export type DayOfSlots = { date: string; slots: Slot[] };

const MOST_DAYS = 31;

/**
 * Times a client could book now. The only source of availability for the
 * booking form, the AI and staff screens. A time shown here can still be taken
 * a moment later, so booking checks everything again.
 */
export async function findAvailability(
  shopId: string,
  query: AvailabilityQuery,
  now: Date,
): Promise<Availability> {
  return asVisitor(shopId, (tx) => availabilityIn(tx, query, now));
}

type Availability = Result<{ days: DayOfSlots[] }, "not_offered">;

/** The same answer inside a booking's own transaction, once the barber is locked. */
export async function availabilityIn(tx: TransactionSql, query: AvailabilityQuery, now: Date): Promise<Availability> {
  const { moving } = query;
  const barbers = await tx<
    { id: string; name: string; minutes: number; pence: number; notice: number; window_days: number }[]
  >`
    select b.id, b.display_name as name,
           coalesce(bs.duration_minutes, s.duration_minutes) as minutes,
           coalesce(bs.price_pence, s.price_pence) as pence,
           shop.booking_notice_minutes as notice, shop.booking_window_days as window_days
    from app.barber_services bs
    join app.barbers b on b.id = bs.barber_id
    join app.services s on s.id = bs.service_id
    join app.shops shop on shop.id = bs.shop_id
    where bs.service_id = ${query.serviceId} and s.active and b.active
      ${query.barberId ? tx`and b.id = ${query.barberId}` : tx``}
    order by b.sort_order, b.display_name`;
  const [first] = barbers;
  if (!first) return { ok: false, error: "not_offered" };

  const today = londonDate(now);
  const lastBookable = addDays(today, query.forStaff ? 365 : first.window_days);
  const start = query.from < today ? today : query.from;
  const notBefore = new Date(now.getTime() + (query.forStaff ? 0 : first.notice * 60_000));
  const dates: string[] = [];
  for (let day = 0; day < Math.min(query.days, MOST_DAYS); day += 1) {
    const date = addDays(start, day);
    if (date <= lastBookable) dates.push(date);
  }
  const last = dates.at(-1);
  if (!last) return { ok: true, days: [] };

  const ids = barbers.map((barber) => barber.id);
  const weeks = await readWeeks(tx, ids);
  const everything = await ownDiary(tx).busyPeriods(ids, londonInstant(start, 0), londonInstant(addDays(last, 1), 0));
  // Bookings never overlap, so the barber and start pick out exactly one.
  const busy = everything.filter((item) => !(
    moving && item.is_booking && item.barber_id === moving.barber_id
    && item.starts_at.getTime() === moving.starts_at.getTime()
  ));
  const lengthOf = (barber: { minutes: number }) =>
    moving ? Math.round((moving.ends_at.getTime() - moving.starts_at.getTime()) / 60_000) : barber.minutes;

  const days = dates.map((date) => {
    const slots = barbers.flatMap((barber) =>
      freeStarts({
        date, notBefore, week: weeks.get(barber.id) ?? [], durationMinutes: lengthOf(barber),
        busy: busy.filter((item) => item.barber_id === barber.id),
      }).map((starts_at): Slot => ({
        barber_id: barber.id, barber_name: barber.name, starts_at,
        ends_at: new Date(starts_at.getTime() + lengthOf(barber) * 60_000), price_pence: barber.pence,
      })),
    );
    const counts = new Map<string, number>();
    for (const item of busy) {
      if (item.is_booking && londonDate(item.starts_at) === date) {
        counts.set(item.barber_id, (counts.get(item.barber_id) ?? 0) + 1);
      }
    }
    return { date, slots: shareBetweenBarbers(slots, counts, ids) };
  });
  return { ok: true, days };
}
