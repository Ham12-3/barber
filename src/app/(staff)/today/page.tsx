import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { homeFor, requireStaff } from "@/auth/session";
import { BookingList } from "@/components/booking-list";
import { DayNav } from "@/components/day-nav";
import { KeepFresh } from "@/components/keep-fresh";
import { MarkButtons } from "@/components/mark-buttons";
import { Button } from "@/components/ui/button";
import { readDay } from "@/core/day";
import { formatTime, londonDate } from "@/core/time";
import { getDaysBookings, type DiaryBooking } from "@/services/diary";

export const metadata: Metadata = { title: "Today" };

const asked = z.object({ date: z.iso.date().optional().catch(undefined) });

export default async function TodayPage({ searchParams }: PageProps<"/today">) {
  const staff = await requireStaff();
  // An owner who does not cut hair has no chair of their own.
  if (!staff.barber_id) redirect(homeFor(staff));
  const now = new Date();
  const today = londonDate(now);
  const date = asked.parse(await searchParams).date ?? today;
  const bookings = await getDaysBookings(staff, date, staff.barber_id);
  const isToday = date === today;
  const { current, next, unmarked } = readDay(bookings, now);

  return (
    <main className="py-6">
      <KeepFresh />
      <h1 className="sr-only">Your day</h1>
      <DayNav base="/today" date={date} today={today} />

      {isToday && (
        <>
          {current && <BigCard label="Now" booking={current} time={`Until ${formatTime(current.ends_at)}`} strong />}
          {next && <BigCard label="Next" booking={next} time={formatTime(next.starts_at)} strong={!current} />}
          {!current && !next && (
            <p className="rounded-xl border-2 p-6 text-4xl font-semibold tracking-tight">Nobody else booked today</p>
          )}
          {unmarked.length > 0 && (
            <section aria-labelledby="unmarked" className="mt-8">
              <h2 id="unmarked" className="mb-3 text-xl font-semibold">Did they come?</h2>
              <ul className="flex flex-col gap-2">
                {unmarked.map((booking) => (
                  <li key={booking.id} className="rounded-lg border bg-card p-4">
                    <p className="mb-3 text-xl font-medium">
                      <span className="tabular-nums">{formatTime(booking.starts_at)}</span> {booking.name_on_booking}
                    </p>
                    <MarkButtons bookingId={booking.id} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <div className="mt-8 grid grid-cols-2 gap-3">
        {isToday && <Button asChild size="lg"><Link href="/bookings/walk-in">Walk-in</Link></Button>}
        <Button asChild size="lg" variant="outline"><Link href={`/bookings/new?date=${date}&from=${date}`}>Add booking</Link></Button>
      </div>

      <section aria-labelledby="all" className="mt-8">
        <h2 id="all" className="mb-3 text-xl font-semibold">All day</h2>
        <BookingList bookings={bookings} />
      </section>
    </main>
  );
}

/** Sized to be read from a metre away. */
function BigCard({ label, booking, time, strong }: { label: string; booking: DiaryBooking; time: string; strong?: boolean }) {
  return (
    <section
      aria-label={label}
      className={`mb-3 rounded-xl p-5 ${strong ? "bg-primary text-primary-foreground" : "border-2 bg-card"}`}
    >
      <Link href={`/bookings/${booking.id}`} className="block rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring">
        <p className="flex items-baseline justify-between gap-4 text-2xl font-medium">
          <span>{label}</span>
          <span className={`font-semibold tabular-nums ${label === "Next" ? "text-6xl" : ""}`}>{time}</span>
        </p>
        <p className="mt-2 text-5xl leading-tight font-semibold tracking-tight [overflow-wrap:anywhere]">{booking.name_on_booking}</p>
        <p className="mt-2 text-3xl leading-tight">{booking.service_name}</p>
      </Link>
      {label === "Now" && (
        <div className="mt-5 rounded-lg bg-background p-3 text-foreground"><MarkButtons bookingId={booking.id} large /></div>
      )}
    </section>
  );
}
