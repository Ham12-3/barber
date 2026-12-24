import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Details } from "@/components/details";
import { PageHeading } from "@/components/page-heading";
import { formatPence } from "@/core/money";
import { formatDate, formatDuration, formatTime } from "@/core/time";
import { findBookingByLink } from "@/services/bookings";

// The address is a secret, so keep it out of search engines and other sites.
export const metadata: Metadata = {
  title: { absolute: "Your booking" }, robots: { index: false, follow: false }, referrer: "no-referrer",
};

const headings = {
  confirmed: "You're booked in",
  completed: "All done",
  no_show: "You missed this one",
  cancelled: "This booking is cancelled",
};

/** Shows one booking. Opening it changes nothing, because email scanners open links. */
export default async function BookingPage({ params }: PageProps<"/b/[token]">) {
  const booking = await findBookingByLink((await params).token);
  if (!booking) notFound();
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-8">
      <PageHeading title={headings[booking.status]}>{booking.shop_name}</PageHeading>
      <Details rows={[
        ["Name", booking.name_on_booking],
        ["When", `${formatDate(booking.starts_at)}, ${formatTime(booking.starts_at)}`],
        ["Service", booking.service_name],
        ["Barber", booking.barber_name],
        ["Length", formatDuration(booking.starts_at, booking.ends_at)],
        ["Price", formatPence(booking.price_pence)],
        ...(booking.shop_address ? [["Where", booking.shop_address] satisfies [string, string]] : []),
      ]} />
      {booking.status === "confirmed" && (
        <p className="mt-6 font-medium">
          Save this page or take a screenshot. To change or cancel, please contact the shop.
        </p>
      )}
    </main>
  );
}
