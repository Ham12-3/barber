import type { DayHours } from "./hours";
import { londonInstant, SLOT_STEP_MINUTES, weekdayOf } from "./time";

export type Busy = { starts_at: Date; ends_at: Date };

/**
 * Every time one barber could start an appointment on one date.
 *
 * It steps through real time from opening, so an appointment is always its full
 * length, even on a day when the clocks change.
 */
export function freeStarts(options: {
  date: string;
  week: DayHours[];
  /** Bookings, held offers and time off. */
  busy: Busy[];
  durationMinutes: number;
  notBefore: Date;
}): Date[] {
  const { date, week, busy, durationMinutes, notBefore } = options;
  const day = week.find((item) => item.weekday === weekdayOf(date));
  if (!day || durationMinutes <= 0) return [];

  const at = (minutes: number) => londonInstant(date, minutes).getTime();
  const blocked = [
    ...day.breaks.map((rest) => [at(rest.start), at(rest.end)] as const),
    ...busy.map((item) => [item.starts_at.getTime(), item.ends_at.getTime()] as const),
  ];
  const length = durationMinutes * 60_000;

  const starts: Date[] = [];
  for (const work of day.work) {
    const close = at(work.end);
    for (let start = at(work.start); start + length <= close; start += SLOT_STEP_MINUTES * 60_000) {
      const isFree = blocked.every(([from, to]) => start + length <= from || start >= to);
      if (isFree && start >= notBefore.getTime()) starts.push(new Date(start));
    }
  }
  return starts;
}

export type Slot = {
  barber_id: string;
  barber_name: string;
  starts_at: Date;
  ends_at: Date;
  price_pence: number;
};

/**
 * For "any barber": one slot per start time, given to whoever has the fewest
 * bookings that day. Ties go to the earlier barber in the shop's own order.
 */
export function shareBetweenBarbers(slots: Slot[], bookingsThatDay: Map<string, number>, order: string[]): Slot[] {
  const rank = (slot: Slot) => [bookingsThatDay.get(slot.barber_id) ?? 0, order.indexOf(slot.barber_id)] as const;
  const best = new Map<number, Slot>();
  for (const slot of slots) {
    const current = best.get(slot.starts_at.getTime());
    if (current) {
      const [count, place] = rank(slot);
      const [currentCount, currentPlace] = rank(current);
      if (count > currentCount || (count === currentCount && place >= currentPlace)) continue;
    }
    best.set(slot.starts_at.getTime(), slot);
  }
  return [...best.values()].sort((a, b) => a.starts_at.getTime() - b.starts_at.getTime());
}
