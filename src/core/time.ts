const LONDON = "Europe/London";
const MINUTE = 60_000;

/** Every appointment starts this many minutes after opening, or a multiple of it. */
export const SLOT_STEP_MINUTES = 15;

const time = new Intl.DateTimeFormat("en-GB", {
  timeZone: LONDON, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const longDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: LONDON, weekday: "long", day: "numeric", month: "long",
});
const shortWeekday = new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, weekday: "short" });
const isoDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: LONDON, year: "numeric", month: "2-digit", day: "2-digit",
});

/** The time on the shop's clock, such as "09:30". */
export const formatTime = (at: Date) => time.format(at);

/** The date in the shop, such as "Thursday 24 December". */
export const formatDate = (at: Date) => longDate.format(at).replace(",", "");

/** "Thu" */
export const formatWeekday = (at: Date) => shortWeekday.format(at);

export function formatDuration(from: Date, to: Date): string {
  // Walk-ins start part way through a minute, so compare what the clock shows.
  const minute = (at: Date) => Math.floor(at.getTime() / MINUTE);
  return `${minute(to) - minute(from)} min`;
}

// Below, a "date" is a plain calendar date in the shop, such as "2026-12-24",
// and "minutes" count from midnight on the shop's clock.

export const londonDate = (at: Date) => isoDate.format(at);

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** 1 is Monday and 7 is Sunday. */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
}

/** "09:30" becomes 570. */
export function minutesOf(clock: string): number {
  const [hours = 0, minutes = 0] = clock.split(":").map(Number);
  return hours * 60 + minutes;
}

/** 570 becomes "09:30". */
export function clockOf(minutes: number): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

/** Minutes after midnight on the shop's clock at this moment. */
export const londonMinutes = (at: Date) => minutesOf(formatTime(at));

/**
 * The moment a clock in the shop shows this time.
 *
 * Twice a year that is unclear. When the clocks go back, 01:30 happens twice
 * and this picks the second. When they go forward, 01:30 never happens and this
 * gives 02:30. Postgres makes the same choices, and a test checks they agree.
 */
export function londonInstant(date: string, minutes: number): Date {
  const winter = new Date(Date.parse(`${date}T00:00:00Z`) + minutes * MINUTE);
  const summer = new Date(winter.getTime() - 60 * MINUTE);
  const wanted = winter.toISOString().slice(0, 16);
  const shows = (at: Date) => `${londonDate(at)}T${formatTime(at)}` === wanted;
  return !shows(winter) && shows(summer) ? summer : winter;
}

// A "month" is written "2026-12".

export const londonMonth = (at: Date) => londonDate(at).slice(0, 7);

export function addMonths(month: string, count: number): string {
  const value = new Date(`${month}-01T00:00:00Z`);
  value.setUTCMonth(value.getUTCMonth() + count);
  return value.toISOString().slice(0, 7);
}

/** The first moment of the month on the shop's clock. */
export const monthStart = (month: string) => londonInstant(`${month}-01`, 0);

/** "December 2026" */
export const formatMonth = (month: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${month}-01T00:00:00Z`));
