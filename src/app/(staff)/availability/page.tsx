import type { Metadata } from "next";
import { z } from "zod";
import { requireOwner } from "@/auth/session";
import { Field, SelectField } from "@/components/action-form";
import { PageHeading } from "@/components/page-heading";
import { Button } from "@/components/ui/button";
import { formatPence } from "@/core/money";
import { formatDate, formatTime, londonDate, londonInstant } from "@/core/time";
import { findAvailability } from "@/services/availability";
import { listBarbers } from "@/services/barbers";
import { listServices } from "@/services/menu";

export const metadata: Metadata = { title: "Free times" };

const query = z.object({
  service: z.uuid().optional().catch(undefined),
  barber: z.uuid().optional().catch(undefined),
  from: z.iso.date().optional().catch(undefined),
});

export default async function AvailabilityPage({ searchParams }: PageProps<"/availability">) {
  const owner = await requireOwner();
  const now = new Date();
  const asked = query.parse(await searchParams);
  const [allServices, allBarbers] = await Promise.all([listServices(owner), listBarbers(owner)]);
  const services = allServices.filter((service) => service.active);
  const barbers = allBarbers.filter((barber) => barber.active);
  const service = services.find((item) => item.id === asked.service) ?? services[0];
  const from = asked.from ?? londonDate(now);
  const result = service && await findAvailability(
    owner.shop_id, { serviceId: service.id, barberId: asked.barber ?? null, from, days: 7 }, now,
  );

  return (
    <main className="py-6">
      <PageHeading title="Free times">Exactly what a client could book right now, for 7 days.</PageHeading>
      {!service ? (
        <p className="rounded-lg border border-dashed p-5 text-muted-foreground">Add a service in Settings first.</p>
      ) : (
        <form className="flex flex-col gap-4">
          <SelectField name="service" label="Service" defaultValue={service.id} key={service.id}
            options={services.map((item) => ({ value: item.id, label: item.name }))} />
          <div className="grid grid-cols-2 gap-4">
            <SelectField name="barber" label="Barber" defaultValue={asked.barber ?? ""} key={asked.barber}
              options={[{ value: "", label: "Any barber" }, ...barbers.map((item) => ({ value: item.id, label: item.display_name }))]} />
            <Field name="from" label="From" type="date" defaultValue={from} />
          </div>
          <Button type="submit" className="self-start">Show times</Button>
        </form>
      )}

      {result && !result.ok && (
        <p className="mt-8 rounded-lg border border-dashed p-5 text-muted-foreground">Nobody offers that at the moment.</p>
      )}
      {result?.ok && result.days.length === 0 && (
        <p className="mt-8 rounded-lg border border-dashed p-5 text-muted-foreground">That&apos;s further ahead than people can book.</p>
      )}
      {result?.ok && result.days.map((day) => (
        <section key={day.date} aria-labelledby={`day-${day.date}`} className="mt-8">
          <h2 id={`day-${day.date}`} className="mb-3 text-lg font-semibold">{formatDate(londonInstant(day.date, 720))}</h2>
          {day.slots.length === 0 && <p className="text-muted-foreground">Nothing free.</p>}
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {day.slots.map((slot) => (
              <li key={slot.starts_at.toISOString()} className="rounded-lg border bg-card px-3 py-2">
                <time dateTime={slot.starts_at.toISOString()} className="block text-lg font-semibold tabular-nums">
                  {formatTime(slot.starts_at)}
                </time>
                <span className="block truncate text-sm text-muted-foreground">
                  {slot.barber_name}, {formatPence(slot.price_pence)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
