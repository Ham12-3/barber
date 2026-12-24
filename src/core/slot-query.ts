import { z } from "zod";
import { addDays, londonDate } from "./time";

export const DAYS_SHOWN = 14;

const optional = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined);

/** What a booking page's address says has been chosen so far. Nonsense is ignored. */
export const slotQuery = z.object({
  service: optional(z.uuid()),
  /** Leave out for any barber. */
  barber: optional(z.uuid()),
  /** First of the days shown. */
  from: optional(z.iso.date()),
  date: optional(z.iso.date()),
  /** The chosen start, and who it is with. */
  at: optional(z.iso.datetime()),
  with: optional(z.uuid()),
  /** From a win-back email, so the booking can be credited to it. Proves nothing else. */
  invite: optional(z.string().regex(/^[\w-]{43}$/)),
});
export type SlotQuery = z.infer<typeof slotQuery>;

export function slotHref(base: string, query: SlotQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  return params.size > 0 ? `${base}?${params}` : base;
}

/** The dates to show, and the addresses of the two weeks either side. */
export function datePages(base: string, query: SlotQuery, now: Date) {
  const today = londonDate(now);
  const from = query.from && query.from > today ? query.from : today;
  const page = (first: string) =>
    slotHref(base, { service: query.service, barber: query.barber, invite: query.invite, from: first });
  const before = addDays(from, -DAYS_SHOWN);
  return {
    from,
    earlier: from > today ? page(before > today ? before : today) : undefined,
    later: page(addDays(from, DAYS_SHOWN)),
  };
}
