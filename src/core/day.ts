type Entry = { starts_at: Date; ends_at: Date; status: string };

/**
 * Sorts a barber's day into what matters now. "Unmarked" have finished but
 * nobody has said whether the client came.
 */
export function readDay<T extends Entry>(bookings: T[], now: Date) {
  const open = bookings.filter((item) => item.status === "confirmed");
  return {
    current: open.find((item) => item.starts_at <= now && item.ends_at > now) ?? null,
    next: open.find((item) => item.starts_at > now) ?? null,
    unmarked: open.filter((item) => item.ends_at <= now),
  };
}
