import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { BarberChoice } from "@/components/barber-choice";
import { Details } from "@/components/details";
import { Notice } from "@/components/notice";
import { PageHeading } from "@/components/page-heading";
import { OtherDates, SlotPicker } from "@/components/slot-picker";
import { formatPence } from "@/core/money";
import { datePages, DAYS_SHOWN, slotHref, slotQuery } from "@/core/slot-query";
import { formatDate, formatTime, londonDate } from "@/core/time";
import { findAvailability } from "@/services/availability";
import { findBookingByLink } from "@/services/booking-links";
import { listPublicServices } from "@/services/public-shop";
import { moveOwnBooking } from "../actions";

export const metadata: Metadata = {
  title: { absolute: "Move your booking" }, robots: { index: false, follow: false }, referrer: "no-referrer",
};

export default async function MoveOwnBookingPage({ params, searchParams }: PageProps<"/b/[token]/move">) {
  const { token } = await params;
  const booking = await findBookingByLink(token);
  if (!booking) notFound();
  const page = `/b/${encodeURIComponent(token)}`;
  if (!booking.can_change) redirect(page);

  const base = `${page}/move`;
  const query = slotQuery.parse(await searchParams);
  const now = new Date();
  const service = (await listPublicServices(booking.shop_id)).find((item) => item.id === booking.service_id);
  const barbers = service?.barbers ?? [];
  const barber = barbers.find((item) => item.id === (query.with ?? query.barber))?.id ?? booking.barber_id;
  const staying = barber === booking.barber_id;
  // The same barber keeps the price already agreed.
  const priced = (pence: number) => (staying ? booking.price_pence : pence);
  const find = (from: string, days: number) => findAvailability(booking.shop_id, {
    serviceId: booking.service_id, barberId: barber, from, days, moving: staying ? booking : undefined,
  }, now);
  const was = `${formatDate(booking.starts_at)}, ${formatTime(booking.starts_at)} with ${booking.barber_name}`;

  let gone = false;
  if (query.at && query.with) {
    const at = new Date(query.at);
    const day = await find(londonDate(at), 1);
    const slot = day.ok && day.days.flatMap((item) => item.slots).find((item) => item.starts_at.getTime() === at.getTime());
    if (slot) return (
      <main className="mx-auto w-full max-w-xl px-4 py-8">
        <PageHeading title="Check and move" back={{ href: slotHref(base, { barber, from: query.from, date: londonDate(at) }), label: "Change time" }} />
        <Details rows={[
          ["From", was],
          ["To", `${formatDate(slot.starts_at)}, ${formatTime(slot.starts_at)} with ${slot.barber_name}`],
          ["Service", booking.service_name],
          ["Price", formatPence(priced(slot.price_pence))],
        ]} />
        <div className="mt-8">
          <ActionForm action={moveOwnBooking.bind(null, token)} submit={`Move to ${formatTime(slot.starts_at)}`} large>
            <input type="hidden" name="barber" value={slot.barber_id} />
            <input type="hidden" name="at" value={slot.starts_at.toISOString()} />
            <input type="hidden" name="pence" value={priced(slot.price_pence)} />
          </ActionForm>
        </div>
      </main>
    );
    gone = true;
  }

  const dates = datePages(base, { ...query, barber, service: undefined }, now);
  const result = await find(dates.from, DAYS_SHOWN);
  const days = result.ok ? result.days : [];
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-8">
      <PageHeading title="Move your booking" back={{ href: page, label: "Your booking" }}>Now {was}.</PageHeading>
      {gone && <Notice strong>Sorry, that time has gone. Please choose another.</Notice>}
      {barbers.length > 1 && (
        <BarberChoice
          people={barbers} current={barber}
          href={(id) => slotHref(base, { barber: id, from: query.from, date: query.date })}
        />
      )}
      {!result.ok ? <Notice>This service isn&apos;t offered at the moment. Please contact the shop.</Notice> : (
        <SlotPicker
          days={days} date={query.date}
          dayHref={(date) => slotHref(base, { barber, from: dates.from, date })}
          slotHref={(slot) => slotHref(base, { barber, from: dates.from, at: slot.starts_at.toISOString(), with: slot.barber_id })}
        />
      )}
      <OtherDates earlier={dates.earlier} later={days.length === DAYS_SHOWN ? dates.later : undefined} />
    </main>
  );
}
