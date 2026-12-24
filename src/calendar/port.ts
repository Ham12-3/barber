import type { Busy } from "@/core/availability";
import type { Database } from "@/db/types";

type Enums = Database["app"]["Enums"];

export type BusyPeriod = Busy & { barber_id: string; is_booking: boolean };
export type DiaryEntry = Busy & { id: string; barber_id: string; name_on_booking: string };

export type NewBooking = Busy & {
  shop_id: string;
  barber_id: string;
  service_id: string;
  client_id: string | null;
  name_on_booking: string;
  price_pence: number;
  source: Enums["booking_source"];
  credited_to?: Enums["booking_credit"];
  conversation_id?: string;
  slot_offer_id?: string;
  winback_message_id?: string;
  marketing_requested?: boolean;
  request_key?: string;
};

export type StatusAnswer = "ok" | "not_found" | "not_started" | "not_open";
export type MoveAnswer = "ok" | "not_found" | "not_open";
export type ClientAnswer = "ok" | "not_verified" | "not_found" | "not_open" | "too_late";

/**
 * The diary. Services use this to find busy times and to make or change
 * bookings, so an outside calendar can be added later.
 *
 * Adding, moving and reopening throw if the time is taken. Use isClash() to
 * recognise that, outside the transaction, because Postgres has ended it.
 */
export type CalendarPort = {
  /** Everything that stops a new appointment: bookings, held offers and time off. */
  busyPeriods(barberIds: string[], from: Date, to: Date): Promise<BusyPeriod[]>;
  /** Live bookings that overlap this time. Leave out "to" for everything after. */
  bookingsBetween(barberIds: string[], from: Date, to?: Date): Promise<DiaryEntry[]>;
  /** Saves a confirmed booking and returns its id. */
  add(booking: NewBooking): Promise<string>;
  /** Staff only. The price stays as agreed. */
  move(bookingId: string, to: Busy & { barber_id: string }): Promise<MoveAnswer>;
  /** Staff only. "confirmed" undoes a completed or no-show mark. */
  setStatus(bookingId: string, status: Enums["booking_status"], now: Date): Promise<StatusAnswer>;
  /**
   * A client moving their own booking, or cancelling it when "to" is null. The
   * diary itself checks the proof: a chat that has verified whose booking it is,
   * or the hash of the booking's own private link.
   */
  changeForClient(
    proof: { conversationId: string } | { linkHash: string }, bookingId: string, now: Date,
    to: (Busy & { barber_id: string; price_pence: number }) | null,
  ): Promise<ClientAnswer>;
};
