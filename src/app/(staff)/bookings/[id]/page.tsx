import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { homeFor, requireStaff } from "@/auth/session";
import { ActionForm } from "@/components/action-form";
import { Details } from "@/components/details";
import { MarkButtons } from "@/components/mark-buttons";
import { PageHeading } from "@/components/page-heading";
import { Button } from "@/components/ui/button";
import { formatPence } from "@/core/money";
import { formatDate, formatDuration, formatTime, londonDate } from "@/core/time";
import { getBooking } from "@/services/staff-bookings";
import { mark } from "../actions";

export const metadata: Metadata = { title: "Booking" };

const statuses = { confirmed: "Booked", completed: "Done", no_show: "No-show", cancelled: "Cancelled" };
const sources = { form: "Online form", staff: "Staff", walk_in: "Walk-in", ai: "AI receptionist", waitlist: "Waitlist" };

export default async function StaffBookingPage({ params }: PageProps<"/bookings/[id]">) {
  const staff = await requireStaff();
  const id = z.uuid().safeParse((await params).id);
  const booking = id.success ? await getBooking(staff, id.data) : null;
  if (!booking) notFound();
  const started = booking.starts_at <= new Date();
  const date = londonDate(booking.starts_at);

  return (
    <main className="py-6">
      <PageHeading title={booking.name_on_booking} back={{ href: `${homeFor(staff)}?date=${date}`, label: "Diary" }} />
      <Details rows={[
        ["Status", statuses[booking.status]],
        ["When", `${formatDate(booking.starts_at)}, ${formatTime(booking.starts_at)}`],
        ["Service", booking.service_name],
        ["Barber", booking.barber_name],
        ["Length", formatDuration(booking.starts_at, booking.ends_at)],
        ["Price", formatPence(booking.price_pence)],
        ["Booked by", sources[booking.source]],
        ...(booking.client_email ? [["Email", booking.client_email] satisfies [string, string]] : []),
      ]} />

      <div className="mt-8 flex flex-col gap-4">
        {booking.status === "confirmed" && (
          <>
            {started && <MarkButtons bookingId={booking.id} large />}
            <Button asChild variant="outline" size="lg"><Link href={`/bookings/${booking.id}/move`}>Move</Link></Button>
            <ActionForm
              action={mark.bind(null, booking.id, "cancelled")} submit="Cancel booking" variant="destructive" large
              confirm={`Cancel ${booking.name_on_booking}'s booking? This can't be undone.`}
            />
            {!started && (
              <p className="text-sm text-muted-foreground">
                {booking.has_client
                  ? "The client gets a message if you move or cancel this."
                  : "There's no way to message this client, so tell them yourself if you move or cancel this."}
              </p>
            )}
          </>
        )}
        {(booking.status === "completed" || booking.status === "no_show") && (
          <ActionForm action={mark.bind(null, booking.id, "confirmed")} submit={`Undo "${statuses[booking.status]}"`} variant="outline" large />
        )}
      </div>
    </main>
  );
}
