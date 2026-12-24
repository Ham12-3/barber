import type { Metadata } from "next";
import { requireOwner } from "@/auth/session";
import { BookingList } from "@/components/booking-list";
import { formatDate } from "@/core/time";
import { getActiveBarbers, getTodaysBookings } from "@/services/diary";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const owner = await requireOwner();
  const [barbers, bookings] = await Promise.all([
    getActiveBarbers(owner.user_id, owner.shop_id),
    getTodaysBookings(owner.user_id, owner.shop_id),
  ]);

  return (
    <main className="py-6">
      <h1 className="text-3xl font-semibold tracking-tight">Today</h1>
      <p className="mt-1 text-muted-foreground">{formatDate(new Date())}</p>
      {barbers.length === 0 && (
        <p className="mt-6 rounded-lg border border-dashed p-5 text-muted-foreground">
          No barbers have been added yet.
        </p>
      )}
      {barbers.map((barber) => (
        <section key={barber.id} aria-labelledby={`barber-${barber.id}`} className="mt-8">
          <h2 id={`barber-${barber.id}`} className="mb-3 text-xl font-semibold">{barber.display_name}</h2>
          <BookingList bookings={bookings.filter((booking) => booking.barber_id === barber.id)} />
        </section>
      ))}
    </main>
  );
}
