import "server-only";
import type { TransactionSql } from "postgres";
import type { Slot } from "@/core/availability";
import { londonDate } from "@/core/time";
import { availabilityIn } from "./availability";

export type Movable = {
  service_id: string; barber_id: string; starts_at: Date; ends_at: Date; price_pence: number;
};

/**
 * Where a client's booking could move to. With the same barber it keeps its
 * agreed price and length. Another barber's own price and length apply.
 */
export async function moveTarget(
  tx: TransactionSql, booking: Movable, barberId: string, startsAt: Date, now: Date,
): Promise<{ ok: true; slot: Slot } | { ok: false; error: "slot_taken"; next: Slot[] } | { ok: false; error: "not_offered" }> {
  const sameBarber = barberId === booking.barber_id;
  const query = {
    serviceId: booking.service_id, barberId, from: londonDate(startsAt), moving: sameBarber ? booking : undefined,
  };
  const free = await availabilityIn(tx, { ...query, days: 1 }, now);
  if (!free.ok) return free;
  const slot = slotAt(free.days, startsAt);
  if (slot) return { ok: true, slot: sameBarber ? { ...slot, price_pence: booking.price_pence } : slot };
  const later = await availabilityIn(tx, { ...query, days: 14 }, now);
  const next = later.ok ? later.days.flatMap((day) => day.slots).filter((item) => item.starts_at >= startsAt) : [];
  return { ok: false, error: "slot_taken", next: next.slice(0, 3) };
}

export const slotAt = (days: { slots: Slot[] }[], startsAt: Date) =>
  days.flatMap((day) => day.slots).find((slot) => slot.starts_at.getTime() === startsAt.getTime());
