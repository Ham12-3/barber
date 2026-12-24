import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Details } from "@/components/details";
import { Notice } from "@/components/notice";
import { PageHeading, Section } from "@/components/page-heading";
import { Button } from "@/components/ui/button";
import { marketingWording } from "@/core/consent";
import { formatMinutes } from "@/core/emails";
import { formatPence } from "@/core/money";
import { formatDate, formatDuration, formatTime } from "@/core/time";
import { findBookingByLink } from "@/services/booking-links";
import { cancelOwnBooking, chooseMarketing } from "./actions";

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
  const { token } = await params;
  const booking = await findBookingByLink(token);
  if (!booking) notFound();
  const when = `${formatDate(booking.starts_at)}, ${formatTime(booking.starts_at)}`;
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-8">
      <PageHeading title={headings[booking.status]}>{booking.shop_name}</PageHeading>
      <Details rows={[
        ["Name", booking.name_on_booking],
        ["When", when],
        ["Service", booking.service_name],
        ["Barber", booking.barber_name],
        ["Length", formatDuration(booking.starts_at, booking.ends_at)],
        ["Price", formatPence(booking.price_pence)],
        ...(booking.shop_address ? [["Where", booking.shop_address] satisfies [string, string]] : []),
      ]} />

      {booking.can_change && (
        <div className="mt-6 flex flex-col gap-4">
          <p className="text-muted-foreground">
            These details are in your email too. You can move or cancel
            {booking.cutoff_minutes > 0 ? ` until ${formatMinutes(booking.cutoff_minutes)} before.` : " any time before it starts."}
          </p>
          <Button asChild variant="outline" size="lg"><Link href={`/b/${encodeURIComponent(token)}/move`}>Move</Link></Button>
          <ActionForm
            action={cancelOwnBooking.bind(null, token)} submit="Cancel booking" variant="destructive" large
            confirm={`Cancel your booking on ${when}? This can't be undone.`}
          />
        </div>
      )}
      {booking.status === "confirmed" && !booking.can_change && booking.starts_at > new Date() && (
        <div className="mt-6"><Notice>It&apos;s too close to the appointment to change it here. Please contact the shop.</Notice></div>
      )}
      {booking.status !== "confirmed" && (
        <Button asChild size="lg" className="mt-6 w-full"><Link href={`/s/${booking.shop_slug}`}>Book again</Link></Button>
      )}

      {booking.marketing !== null && (
        <Section title="Offers and reminders" intro={booking.marketing
          ? `On. ${booking.shop_name} can email you. Turning it off works straight away.`
          : `Off. ${marketingWording(booking.shop_name)}`}
        >
          <ActionForm
            action={chooseMarketing.bind(null, token, !booking.marketing)} variant="outline"
            submit={booking.marketing ? "Turn off" : "Turn on"}
          />
        </Section>
      )}
    </main>
  );
}
