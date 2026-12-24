import { WEEKDAYS } from "./hours";
import { addDays, clockOf, formatDate, londonInstant } from "./time";

/** What someone on the waitlist would accept. Minutes are start times on the shop's clock. */
export type Wanted = { weekdays: number[]; earliest: number; latest: number; from: string; to: string };

const day = (date: string) => formatDate(londonInstant(date, 720));

/** "Monday or Friday", "Any day" */
export function formatWeekdays(weekdays: number[]): string {
  if (weekdays.length === 7) return "Any day";
  return new Intl.ListFormat("en-GB", { type: "disjunction" })
    .format([...weekdays].sort().map((weekday) => WEEKDAYS[weekday - 1] ?? ""));
}

/** "Monday or Friday, starting between 09:00 and 17:00, from Friday 2 January to Friday 16 January" */
export const formatWanted = ({ weekdays, earliest, latest, from, to }: Wanted) =>
  `${formatWeekdays(weekdays)}, starting between ${clockOf(earliest)} and ${clockOf(latest)}, `
  + (from === to ? `on ${day(from)}` : `from ${day(from)} to ${day(to)}`);

/** Whether the dates include at least one of the weekdays, so an offer is possible. */
export function hasPossibleDay({ weekdays, from, to }: Wanted): boolean {
  for (let step = 0; step < 7 && addDays(from, step) <= to; step += 1) {
    if (weekdays.includes(new Date(`${addDays(from, step)}T00:00:00Z`).getUTCDay() || 7)) return true;
  }
  return false;
}
