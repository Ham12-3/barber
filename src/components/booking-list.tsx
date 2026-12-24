import Link from "next/link";
import { Notice } from "@/components/notice";
import { formatPence } from "@/core/money";
import { formatDuration, formatTime } from "@/core/time";
import type { DiaryBooking } from "@/services/diary";

const labels: Record<DiaryBooking["status"], string> = {
  confirmed: "",
  completed: "Done",
  no_show: "No-show",
  cancelled: "Cancelled",
};

export function BookingList({ bookings }: { bookings: DiaryBooking[] }) {
  if (bookings.length === 0) return <Notice>No bookings.</Notice>;
  return (
    <ul className="flex flex-col gap-2">
      {bookings.map((booking) => {
        const over = booking.status !== "confirmed";
        return (
          <li key={booking.id}>
            <Link
              href={`/bookings/${booking.id}`}
              className={`flex items-center gap-4 rounded-lg border p-4 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 ${over ? "text-muted-foreground" : "bg-card"}`}
            >
              <time dateTime={booking.starts_at.toISOString()} className="w-20 shrink-0 text-2xl font-semibold tabular-nums">
                {formatTime(booking.starts_at)}
              </time>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xl font-medium">{booking.name_on_booking}</span>
                <span className="block text-muted-foreground">
                  {booking.service_name}, {formatDuration(booking.starts_at, booking.ends_at)}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block tabular-nums">{formatPence(booking.price_pence)}</span>
                <span className="block text-sm font-medium">{labels[booking.status]}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
