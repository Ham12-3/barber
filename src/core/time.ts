const LONDON = "Europe/London";

const time = new Intl.DateTimeFormat("en-GB", {
  timeZone: LONDON, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const longDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: LONDON, weekday: "long", day: "numeric", month: "long",
});

/** The time on the shop's clock, such as "09:30". */
export const formatTime = (at: Date) => time.format(at);

/** The date in the shop, such as "Thursday 24 December". */
export const formatDate = (at: Date) => longDate.format(at).replace(",", "");

export function formatDuration(from: Date, to: Date): string {
  return `${Math.round((to.getTime() - from.getTime()) / 60_000)} min`;
}
