import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { homeFor, requireStaff } from "@/auth/session";
import { BookingList } from "@/components/booking-list";
import { formatDate } from "@/core/time";
import { getTodaysBookings } from "@/services/diary";

export const metadata: Metadata = { title: "Today" };

export default async function TodayPage() {
  const staff = await requireStaff();
  // An owner who does not cut hair has no chair of their own.
  if (!staff.barber_id) redirect(homeFor(staff));
  const bookings = await getTodaysBookings(staff.user_id, staff.shop_id, staff.barber_id);

  return (
    <main className="py-6">
      <h1 className="text-3xl font-semibold tracking-tight">Your day</h1>
      <p className="mt-1 mb-6 text-muted-foreground">{formatDate(new Date())}</p>
      <BookingList bookings={bookings} />
    </main>
  );
}
