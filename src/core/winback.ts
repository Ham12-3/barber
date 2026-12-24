/** Who has stopped coming, and what we may say to them. */

export const LEAST_VISITS = 3;
/** Between messages to one client, and how long "not this time" lasts. */
export const QUIET_DAYS = 30;
export const LONGEST_MESSAGE = 600;

export type Regular = {
  /** The shop's own dates of completed visits, oldest first, each day once. */
  visits: string[];
  /** Has a booking to come, or a later one nobody has marked as done yet. */
  booked: boolean;
  has_email: boolean;
  consent: boolean;
  /** Sent a win-back message in the last 30 days. */
  messaged: boolean;
  /** The owner said "not this time" in the last 30 days. */
  dismissed: boolean;
};

export type Verdict = {
  /** The middle gap between visits, in days. Null with too few visits. */
  gapDays: number | null;
  daysSince: number | null;
  overdue: boolean;
  /** Why no message may be sent, or null if one may. */
  blocked: "few_visits" | "booked" | "not_overdue" | "messaged" | "dismissed" | "no_email" | "no_consent" | null;
};

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export function judge(client: Regular, today: string, multiplier: number): Verdict {
  const { visits } = client;
  const last = visits.at(-1);
  const daysSince = last ? daysBetween(last, today) : null;
  if (!last || daysSince === null || visits.length < LEAST_VISITS) {
    return { gapDays: null, daysSince, overdue: false, blocked: "few_visits" };
  }
  // The median, so one long holiday doesn't change what is usual.
  const gaps = visits.slice(1).map((date, index) => daysBetween(visits[index] ?? date, date)).sort((a, b) => a - b);
  const middle = gaps.length / 2;
  const gapDays = ((gaps[Math.ceil(middle) - 1] ?? 0) + (gaps[Math.floor(middle)] ?? 0)) / 2;
  const late = daysSince >= gapDays * multiplier;
  const overdue = late && !client.booked;
  const blocked = client.booked ? "booked" : !late ? "not_overdue" : client.messaged ? "messaged"
    : client.dismissed ? "dismissed" : !client.has_email ? "no_email" : !client.consent ? "no_consent" : null;
  return { gapDays, daysSince, overdue, blocked };
}

/**
 * The AI's words if they are safe to put in front of the owner, or null. It
 * knows no prices, offers or free times, so any it mentions are made up.
 */
export function checkDraft(text: string): string | null {
  const draft = text.trim().replace(/\n{3,}/g, "\n\n");
  if (draft.length < 20 || draft.length > 400) return null;
  const invented = /\d|[£$€%@<>*#]|https?:|www\.|\b(free|discount|discounted|offers?|deals?|voucher|half[- ]price|refund|guaranteed?)\b/i;
  return invented.test(draft.replace(/\bfeel free\b/gi, "")) ? null : draft;
}

/** Used when the AI is off, out of budget, or wrote something we can't use. */
export const plainDraft = (barber: string | null) =>
  `Hi there,\n\nIt's been a little while since your last visit, so we wanted to say hello. If you're ready for a tidy-up, ${barber ?? "we"} would be glad to see you.`;
