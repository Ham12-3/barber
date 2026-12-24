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
  if (bookings.length === 0) {
    return <p className="rounded-lg border border-dashed p-5 text-muted-foreground">No bookings today.</p>;
  }
  return (
    <ul className="flex flex-col gap-2">
      {bookings.map((booking) => (
        <li key={booking.id} className="flex items-center gap-4 rounded-lg border bg-card p-4">
          <time dateTime={booking.starts_at.toISOString()} className="w-16 shrink-0 text-xl font-semibold tabular-nums">
            {formatTime(booking.starts_at)}
          </time>
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-medium">{booking.name_on_booking}</p>
            <p className="truncate text-sm text-muted-foreground">
              {booking.service_name}, {formatDuration(booking.starts_at, booking.ends_at)}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="tabular-nums">{formatPence(booking.price_pence)}</p>
            <p className="text-sm font-medium text-muted-foreground">{labels[booking.status]}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
