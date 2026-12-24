import { clockOf, londonDate, londonInstant, weekdayOf } from "./time";

/** Minutes after midnight on the shop's clock. */
export type Span = { start: number; end: number };
export type DayHours = { weekday: number; work: Span[]; breaks: Span[] };

export const WEEKDAYS = [
  "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
] as const;

export const weekdayName = (weekday: number) => WEEKDAYS[weekday - 1] ?? "";
export const formatSpan = (span: Span) => `${clockOf(span.start)} to ${clockOf(span.end)}`;

/** What is wrong with one day's hours, or null if they make sense. */
export function hoursProblem(day: DayHours): string | null {
  const name = weekdayName(day.weekday);
  for (const work of day.work) {
    if (work.end <= work.start) return `${name}: the finish must be after the start.`;
  }
  for (const rest of day.breaks) {
    if (rest.end <= rest.start) return `${name}: the break must end after it starts.`;
    if (!day.work.some((work) => rest.start > work.start && rest.end < work.end)) {
      return `${name}: the break must be inside working hours.`;
    }
  }
  return null;
}

/** Whether a barber is at work, and not on a break, for the whole of this time. */
export function isWithinHours(startsAt: Date, endsAt: Date, week: DayHours[]): boolean {
  const date = londonDate(startsAt);
  const day = week.find((item) => item.weekday === weekdayOf(date));
  if (!day) return false;
  const instant = (minutes: number) => londonInstant(date, minutes);
  return (
    day.work.some((work) => startsAt >= instant(work.start) && endsAt <= instant(work.end)) &&
    !day.breaks.some((rest) => startsAt < instant(rest.end) && endsAt > instant(rest.start))
  );
}
