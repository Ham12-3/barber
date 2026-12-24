import type { Busy } from "@/core/availability";

export type BusyPeriod = Busy & { barber_id: string; is_booking: boolean };
export type DiaryEntry = Busy & { id: string; barber_id: string; name_on_booking: string };

/**
 * The diary. Services use this and never read the diary tables themselves, so
 * an outside calendar can be added later. Phase 3 adds making, moving and
 * cancelling bookings.
 */
export type CalendarPort = {
  /** Everything that stops a new appointment: bookings, held offers and time off. */
  busyPeriods(barberIds: string[], from: Date, to: Date): Promise<BusyPeriod[]>;
  /** Live bookings that overlap this time. Leave out "to" for everything after. */
  bookingsBetween(barberIds: string[], from: Date, to?: Date): Promise<DiaryEntry[]>;
};
