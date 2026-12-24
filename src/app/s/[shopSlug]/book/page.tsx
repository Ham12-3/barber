import { randomUUID } from "node:crypto";
import Link from "next/link";
import { ActionForm, CheckField, Field } from "@/components/action-form";
import { Details } from "@/components/details";
import { Notice } from "@/components/notice";
import { PageHeading, RowLink } from "@/components/page-heading";
import { OtherDates, SlotPicker } from "@/components/slot-picker";
import type { Slot } from "@/core/availability";
import { formatPence } from "@/core/money";
import { datePages, DAYS_SHOWN, slotHref, slotQuery, type SlotQuery } from "@/core/slot-query";
import { formatDate, formatDuration, formatTime, londonDate } from "@/core/time";
import { findAvailability } from "@/services/availability";
import { listPublicServices, type PublicService, type PublicShop } from "@/services/public-shop";
import { requireShop } from "../shop";
import { submitBooking } from "./actions";
import { marketingWording } from "./forms";

export default async function BookPage({ params, searchParams }: PageProps<"/s/[shopSlug]/book">) {
  const shop = await requireShop((await params).shopSlug);
  const query = slotQuery.parse(await searchParams);
  const base = `/s/${shop.slug}/book`;
  const services = await listPublicServices(shop.id);
  const service = services.find((item) => item.id === query.service);
  if (!service) return <ChooseService base={base} services={services} />;

  const now = new Date();
  if (query.at && query.with) {
    const date = londonDate(new Date(query.at));
    const day = await findAvailability(shop.id, { serviceId: service.id, barberId: query.with, from: date, days: 1 }, now);
    const wanted = new Date(query.at).getTime();
    const slot = day.ok ? day.days.flatMap((item) => item.slots).find((item) => item.starts_at.getTime() === wanted) : null;
    if (slot) return <Confirm base={base} shop={shop} service={service} query={query} slot={slot} />;
    return <ChooseTime base={base} shop={shop} service={service} query={{ ...query, from: date, date }} now={now} gone />;
  }
  return <ChooseTime base={base} shop={shop} service={service} query={query} now={now} />;
}

function ChooseService({ base, services }: { base: string; services: PublicService[] }) {
  const range = (low: string, high: string) => (low === high ? low : `from ${low}`);
  return (
    <main className="py-6">
      <PageHeading title="Book an appointment">What would you like?</PageHeading>
      {services.length === 0 && <Notice>Online booking isn&apos;t open yet. Please contact the shop.</Notice>}
      <ul className="flex flex-col gap-2">
        {services.map((service) => (
          <RowLink
            key={service.id} href={slotHref(base, { service: service.id })} title={service.name}
            detail={[range(`${service.least_minutes} min`, `${service.most_minutes} min`), service.description].filter(Boolean).join(". ")}
            aside={range(formatPence(service.least_pence), formatPence(service.most_pence))}
          />
        ))}
      </ul>
    </main>
  );
}

async function ChooseTime({ base, shop, service, query, now, gone }: {
  base: string; shop: PublicShop; service: PublicService; query: SlotQuery; now: Date; gone?: boolean;
}) {
  const barber = service.barbers.find((item) => item.id === query.barber);
  const chosen = { service: service.id, barber: barber?.id };
  const dates = datePages(base, { ...query, ...chosen }, now);
  const result = await findAvailability(shop.id, {
    serviceId: service.id, barberId: barber?.id ?? null, from: dates.from, days: DAYS_SHOWN,
  }, now);
  const days = result.ok ? result.days : [];
  const people = [{ id: undefined, name: "Any barber" }, ...service.barbers];

  return (
    <main className="py-6">
      <PageHeading title={service.name} back={{ href: base, label: "All services" }}>Pick a barber, a day and a time.</PageHeading>
      {gone && <Notice strong>Sorry, that time has gone. Please choose another.</Notice>}
      <nav aria-label="Choose a barber" className="mb-6">
        <ul className="flex flex-wrap gap-2">
          {people.map((person) => (
            <li key={person.name}>
              <Link
                href={slotHref(base, { ...chosen, barber: person.id, from: query.from, date: query.date })} scroll={false}
                aria-current={person.id === barber?.id ? "true" : undefined}
                className="flex min-h-11 items-center rounded-full border border-input bg-card px-4 font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=true]:border-primary aria-[current=true]:bg-primary aria-[current=true]:text-primary-foreground"
              >
                {person.name}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <SlotPicker
        days={days} date={query.date} showBarber={!barber} showPrice={service.least_pence !== service.most_pence}
        dayHref={(date) => slotHref(base, { ...chosen, from: dates.from, date })}
        slotHref={(slot) => slotHref(base, { ...chosen, at: slot.starts_at.toISOString(), with: slot.barber_id })}
      />
      <OtherDates earlier={dates.earlier} later={days.length === DAYS_SHOWN ? dates.later : undefined} />
    </main>
  );
}

function Confirm({ base, shop, service, query, slot }: {
  base: string; shop: PublicShop; service: PublicService; query: SlotQuery; slot: Slot;
}) {
  const back = slotHref(base, { service: service.id, barber: query.barber, from: londonDate(slot.starts_at), date: londonDate(slot.starts_at) });
  return (
    <main className="py-6">
      <PageHeading title="Check and book" back={{ href: back, label: "Change time" }} />
      <Details rows={[
        ["Service", service.name],
        ["Barber", slot.barber_name],
        ["When", `${formatDate(slot.starts_at)}, ${formatTime(slot.starts_at)}`],
        ["Length", formatDuration(slot.starts_at, slot.ends_at)],
        ["Price", formatPence(slot.price_pence)],
      ]} />
      <div className="mt-8">
        <ActionForm action={submitBooking.bind(null, shop.slug)} submit={`Book for ${formatTime(slot.starts_at)}`} large>
          <input type="hidden" name="service" value={service.id} />
          <input type="hidden" name="barber" value={slot.barber_id} />
          <input type="hidden" name="at" value={slot.starts_at.toISOString()} />
          <input type="hidden" name="pence" value={slot.price_pence} />
          <input type="hidden" name="key" value={randomUUID()} />
          <Field name="name" label="Your name" autoComplete="name" required maxLength={120} />
          <Field
            name="email" label="Email" type="email" autoComplete="email" inputMode="email" required maxLength={254}
            hint={`${shop.name} uses this for your booking.`}
          />
          <CheckField name="marketing" label={marketingWording(shop.name)} />
        </ActionForm>
        <p className="mt-4 text-sm text-muted-foreground">You pay at the shop.</p>
      </div>
    </main>
  );
}
