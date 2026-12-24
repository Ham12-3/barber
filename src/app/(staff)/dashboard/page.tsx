import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { requireOwner } from "@/auth/session";
import { BookingList } from "@/components/booking-list";
import { DayNav } from "@/components/day-nav";
import { KeepFresh } from "@/components/keep-fresh";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { londonDate } from "@/core/time";
import { getDaysBarbers, getDaysBookings } from "@/services/diary";

export const metadata: Metadata = { title: "Diary" };

const asked = z.object({ date: z.iso.date().optional().catch(undefined) });

export default async function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  const owner = await requireOwner();
  const today = londonDate(new Date());
  const date = asked.parse(await searchParams).date ?? today;
  const [barbers, bookings] = await Promise.all([getDaysBarbers(owner, date), getDaysBookings(owner, date)]);

  return (
    <main className="py-6">
      <KeepFresh />
      <h1 className="mb-4 text-3xl font-semibold tracking-tight">Diary</h1>
      <DayNav base="/dashboard" date={date} today={today} />
      {barbers.length === 0 ? <Notice>No barbers have been added yet.</Notice> : (
        <div className="grid grid-cols-2 gap-3">
          {date === today && <Button asChild size="lg"><Link href="/bookings/walk-in">Walk-in</Link></Button>}
          <Button asChild size="lg" variant="outline"><Link href={`/bookings/new?date=${date}&from=${date}`}>Add booking</Link></Button>
        </div>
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
