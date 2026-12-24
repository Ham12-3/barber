import type { Metadata } from "next";
import { homeFor, requireStaff } from "@/auth/session";
import { ActionForm, Field, SelectField } from "@/components/action-form";
import { Details } from "@/components/details";
import { Notice } from "@/components/notice";
import { PageHeading } from "@/components/page-heading";
import { OtherDates, SlotPicker } from "@/components/slot-picker";
import { Button } from "@/components/ui/button";
import { datePages, DAYS_SHOWN, slotHref, slotQuery } from "@/core/slot-query";
import { formatDate, formatTime } from "@/core/time";
import { findAvailability } from "@/services/availability";
import { createBooking } from "../actions";
import { bookableBy } from "../choices";

export const metadata: Metadata = { title: "Add booking" };
const BASE = "/bookings/new";

export default async function NewBookingPage({ searchParams }: PageProps<"/bookings/new">) {
  const staff = await requireStaff();
  const query = slotQuery.parse(await searchParams);
  const services = await bookableBy(staff);
  const service = services.find((item) => item.id === query.service) ?? services[0];
  const home = { href: homeFor(staff), label: "Diary" };
  if (!service) {
    return (
      <main className="py-6">
        <PageHeading title="Add booking" back={home} />
        <Notice>There are no services to book yet. The owner can add them in Settings.</Notice>
      </main>
    );
  }

  const chosen = { service: service.id, barber: service.barbers.find((item) => item.id === query.barber)?.id };
  const seat = service.barbers.find((item) => item.id === query.with);
  if (query.at && seat) {
    const at = new Date(query.at);
    return (
      <main className="py-6">
        <PageHeading title="Add booking" back={{ href: slotHref(BASE, { ...chosen, from: query.from, date: query.date }), label: "Change time" }} />
        <Details rows={[
          ["Service", service.name], ["Barber", seat.name], ["When", `${formatDate(at)}, ${formatTime(at)}`],
        ]} />
        <div className="mt-8">
          <ActionForm action={createBooking} submit="Add booking" large>
            <input type="hidden" name="service" value={service.id} />
            <input type="hidden" name="barber" value={seat.id} />
            <input type="hidden" name="at" value={query.at} />
            <Field name="name" label="Client's name" required maxLength={120} autoComplete="off" />
            <Field name="email" label="Email (optional)" type="email" inputMode="email" maxLength={254} autoComplete="off" />
          </ActionForm>
        </div>
      </main>
    );
  }

  const now = new Date();
  const dates = datePages(BASE, { ...query, ...chosen }, now);
  // A barber's list holds only their own chair, so "any" still means theirs.
  const barberId = chosen.barber ?? (staff.role === "owner" ? null : staff.barber_id);
  const result = await findAvailability(staff.shop_id, {
    serviceId: service.id, barberId, from: dates.from, days: DAYS_SHOWN, forStaff: true,
  }, now);

  return (
    <main className="py-6">
      <PageHeading title="Add booking" back={home}>For someone on the phone or in the shop.</PageHeading>
      <form className="mb-6 flex flex-col gap-4">
        <SelectField
          name="service" label="Service" defaultValue={service.id} key={service.id}
          options={services.map((item) => ({ value: item.id, label: item.name }))}
        />
        {staff.role === "owner" && (
          <SelectField
            name="barber" label="Barber" defaultValue={chosen.barber ?? ""} key={chosen.barber}
            options={[{ value: "", label: "Any barber" }, ...service.barbers.map((item) => ({ value: item.id, label: item.name }))]}
          />
        )}
        <input type="hidden" name="from" value={dates.from} />
        {query.date && <input type="hidden" name="date" value={query.date} />}
        <Button type="submit" variant="outline" className="self-start">Show times</Button>
      </form>
      <SlotPicker
        days={result.ok ? result.days : []} date={query.date} showBarber={staff.role === "owner" && !chosen.barber}
        dayHref={(date) => slotHref(BASE, { ...chosen, from: dates.from, date })}
        slotHref={(slot) => slotHref(BASE, {
          ...chosen, from: dates.from, date: query.date, at: slot.starts_at.toISOString(), with: slot.barber_id,
        })}
      />
      <OtherDates earlier={dates.earlier} later={dates.later} />
    </main>
  );
}
