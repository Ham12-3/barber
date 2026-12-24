import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireStaff } from "@/auth/session";
import { ActionForm, SelectField } from "@/components/action-form";
import { Details } from "@/components/details";
import { Notice } from "@/components/notice";
import { PageHeading } from "@/components/page-heading";
import { OtherDates, SlotPicker } from "@/components/slot-picker";
import { Button } from "@/components/ui/button";
import { datePages, DAYS_SHOWN, slotHref, slotQuery } from "@/core/slot-query";
import { formatDate, formatTime } from "@/core/time";
import { findAvailability } from "@/services/availability";
import { getBooking } from "@/services/staff-bookings";
import { moveTo } from "../../actions";
import { bookableBy } from "../../choices";

export const metadata: Metadata = { title: "Move booking" };

export default async function MovePage({ params, searchParams }: PageProps<"/bookings/[id]/move">) {
  const staff = await requireStaff();
  const id = z.uuid().safeParse((await params).id);
  const booking = id.success ? await getBooking(staff, id.data) : null;
  if (!booking) notFound();
  const page = `/bookings/${booking.id}`;
  const base = `${page}/move`;
  const query = slotQuery.parse(await searchParams);
  const heading = <PageHeading title={`Move ${booking.name_on_booking}`} back={{ href: page, label: "Booking" }} />;
  if (booking.status !== "confirmed") {
    return <main className="py-6">{heading}<Notice>This booking is already finished or cancelled.</Notice></main>;
  }

  const was = `${formatDate(booking.starts_at)}, ${formatTime(booking.starts_at)} with ${booking.barber_name}`;
  const service = (await bookableBy(staff)).find((item) => item.id === booking.service_id);
  const seat = service?.barbers.find((item) => item.id === query.with);
  if (query.at && seat) {
    const at = new Date(query.at);
    return (
      <main className="py-6">
        <PageHeading title={`Move ${booking.name_on_booking}`} back={{ href: slotHref(base, { barber: query.barber, from: query.from, date: query.date }), label: "Change time" }} />
        <Details rows={[["From", was], ["To", `${formatDate(at)}, ${formatTime(at)} with ${seat.name}`]]} />
        <div className="mt-8">
          <ActionForm action={moveTo.bind(null, booking.id)} submit="Move booking" large>
            <input type="hidden" name="barber" value={seat.id} />
            <input type="hidden" name="at" value={query.at} />
          </ActionForm>
        </div>
      </main>
    );
  }

  const now = new Date();
  // Stays with the same barber unless the owner picks another.
  const others = staff.role === "owner" ? service?.barbers ?? [] : [];
  const barber = others.find((item) => item.id === query.barber)?.id ?? booking.barber_id;
  const dates = datePages(base, { ...query, barber }, now);
  const result = await findAvailability(staff.shop_id, {
    serviceId: booking.service_id, barberId: barber,
    from: dates.from, days: DAYS_SHOWN, forStaff: true, moving: booking,
  }, now);
  return (
    <main className="py-6">
      {heading}
      <p className="-mt-3 mb-6 text-muted-foreground">Now {was}. The price stays the same.</p>
      {others.length > 0 && (
        <form className="mb-6 flex items-end gap-3">
          <div className="flex-1">
            <SelectField
              name="barber" label="Barber" defaultValue={barber} key={barber}
              options={others.map((item) => ({ value: item.id, label: item.name }))}
            />
          </div>
          <input type="hidden" name="from" value={dates.from} />
          <Button type="submit" variant="outline">Show times</Button>
        </form>
      )}
      {!result.ok ? <Notice>This barber isn&apos;t offering this service at the moment.</Notice> : (
        <SlotPicker
          days={result.days} date={query.date}
          dayHref={(date) => slotHref(base, { barber, from: dates.from, date })}
          slotHref={(slot) => slotHref(base, {
            barber, from: dates.from, date: query.date, at: slot.starts_at.toISOString(), with: slot.barber_id,
          })}
        />
      )}
      <OtherDates earlier={dates.earlier} later={dates.later} />
    </main>
  );
}
