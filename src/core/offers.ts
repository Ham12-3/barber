import { londonMinutes } from "./time";

const HOUR = 60;

/**
 * How long someone has to claim a slot, in minutes. Shorter when the slot is
 * soon, and null when it is too soon to offer at all.
 */
export function offerMinutes(startsAt: Date, now: Date, shopMinutes: number): number | null {
  const away = (startsAt.getTime() - now.getTime()) / 60_000;
  if (away < HOUR) return null;
  if (away < 4 * HOUR) return Math.min(shopMinutes, 10);
  if (away < 24 * HOUR) return Math.min(shopMinutes, 15);
  return shopMinutes;
}

/** Offers go out between 08:00 and 21:00 on the shop's clock. */
export function isOfferTime(now: Date): boolean {
  const minutes = londonMinutes(now);
  return minutes >= 8 * HOUR && minutes < 21 * HOUR;
}

/** People offered the same slot, one after another, before it is left on public sale. */
export const MOST_TURNS = 3;
