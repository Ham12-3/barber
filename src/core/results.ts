/**
 * The month's results. Every booking here carries a credit that the database
 * has tied to one chat, waitlist offer or win-back message. Nothing is guessed.
 */

export const CREDITS = ["ai", "waitlist", "winback"] as const;
export type Credit = (typeof CREDITS)[number];

export type CreditedBooking = {
  id: string;
  credited_to: Credit;
  status: "confirmed" | "completed" | "no_show" | "cancelled";
  starts_at: Date;
  ends_at: Date;
  price_pence: number;
  name_on_booking: string;
  service: string;
  barber: string;
};

export type Tally = {
  /** Done, and so earned. */
  completed: number;
  completed_pence: number;
  /** Still to come. */
  upcoming: number;
  upcoming_pence: number;
  /** Over, but nobody has said whether they came. Not counted as earned. */
  unmarked: number;
  /** No-shows and cancellations. Never counted. */
  lost: number;
  bookings: CreditedBooking[];
};

export function tally(rows: CreditedBooking[], now: Date): Record<Credit, Tally> {
  const count = (credit: Credit): Tally => {
    const bookings = rows.filter((row) => row.credited_to === credit);
    const completed = bookings.filter((row) => row.status === "completed");
    const open = bookings.filter((row) => row.status === "confirmed");
    const upcoming = open.filter((row) => row.ends_at > now);
    const pence = (list: CreditedBooking[]) => list.reduce((sum, row) => sum + row.price_pence, 0);
    return {
      completed: completed.length, completed_pence: pence(completed),
      upcoming: upcoming.length, upcoming_pence: pence(upcoming),
      unmarked: open.length - upcoming.length,
      lost: bookings.length - completed.length - open.length,
      bookings,
    };
  };
  return { ai: count("ai"), waitlist: count("waitlist"), winback: count("winback") };
}
