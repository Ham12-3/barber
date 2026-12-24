import { randomUUID } from "node:crypto";
import Link from "next/link";
import { chatIsOpen } from "@/ai/chat";
import { claude } from "@/ai/claude";
import { ActionForm, CheckField, Field } from "@/components/action-form";
import { BarberChoice } from "@/components/barber-choice";
import { Details } from "@/components/details";
import { Notice } from "@/components/notice";
import { PageHeading, RowLink } from "@/components/page-heading";
import { OtherDates, SlotPicker } from "@/components/slot-picker";
import type { Slot } from "@/core/availability";
import { marketingWording } from "@/core/consent";
import { formatPence } from "@/core/money";
import { datePages, DAYS_SHOWN, slotHref, slotQuery, type SlotQuery } from "@/core/slot-query";
import { formatDate, formatDuration, formatTime, londonDate } from "@/core/time";
import { findAvailability } from "@/services/availability";
import { listPublicServices, type PublicService, type PublicShop } from "@/services/public-shop";
import { requireShop } from "../shop";
import { submitBooking } from "./actions";

export default async function BookPage({ params, searchParams }: PageProps<"/s/[shopSlug]/book">) {
  const shop = await requireShop((await params).shopSlug);
  const query = slotQuery.parse(await searchParams);
  const base = `/s/${shop.slug}/book`;
  const services = await listPublicServices(shop.id);
  const service = services.find((item) => item.id === query.service);
  const now = new Date();
  if (!service) {
    // A win-back booking is traced by its invite, which the chat doesn't carry.
    const chat = !query.invite && (await chatIsOpen(claude(), shop.id, now)) ? `/s/${shop.slug}` : undefined;
    return <ChooseService base={base} services={services} invite={query.invite} chat={chat} />;
  }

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

function ChooseService({ base, services, invite, chat }: {
  base: string; services: PublicService[]; invite?: string; chat?: string;
}) {
  const range = (low: string, high: string) => (low === high ? low : `from ${low}`);
  return (
    <main className="py-6">
      <PageHeading title="Book an appointment">What would you like?</PageHeading>
      {chat && (
        <p className="mb-4">
          Rather ask a question?{" "}
          <Link href={chat} className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">
            Chat with our AI assistant
          </Link>
        </p>
      )}
      {services.length === 0 && <Notice>Online booking isn&apos;t open yet. Please contact the shop.</Notice>}
      <ul className="flex flex-col gap-2">
        {services.map((service) => (
          <RowLink
            key={service.id} href={slotHref(base, { service: service.id, invite })} title={service.name}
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
  const chosen = { service: service.id, barber: barber?.id, invite: query.invite };
  const dates = datePages(base, { ...query, ...chosen }, now);
  const result = await findAvailability(shop.id, {
    serviceId: service.id, barberId: barber?.id ?? null, from: dates.from, days: DAYS_SHOWN,
  }, now);
  const days = result.ok ? result.days : [];
  const people = [{ id: undefined, name: "Any barber" }, ...service.barbers];

  return (
    <main className="py-6">
      <PageHeading title={service.name} back={{ href: slotHref(base, { invite: query.invite }), label: "All services" }}>Pick a barber, a day and a time.</PageHeading>
      {gone && <Notice strong>Sorry, that time has gone. Please choose another.</Notice>}
      <BarberChoice
        people={people} current={barber?.id}
        href={(id) => slotHref(base, { ...chosen, barber: id, from: query.from, date: query.date })}
      />
      <SlotPicker
        days={days} date={query.date} showBarber={!barber} showPrice={service.least_pence !== service.most_pence}
        dayHref={(date) => slotHref(base, { ...chosen, from: dates.from, date })}
        slotHref={(slot) => slotHref(base, { ...chosen, at: slot.starts_at.toISOString(), with: slot.barber_id })}
      />
      <OtherDates earlier={dates.earlier} later={days.length === DAYS_SHOWN ? dates.later : undefined} />
      <p className="mt-6 rounded-lg border border-dashed p-5">
        Nothing suits?{" "}
        <Link
          href={slotHref(`/s/${shop.slug}/waitlist`, { service: service.id, barber: barber?.id, date: query.date })}
          className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4"
        >
          Join the waitlist
        </Link>{" "}
        and we&apos;ll email you if someone cancels.
      </p>
    </main>
  );
}

function Confirm({ base, shop, service, query, slot }: {
  base: string; shop: PublicShop; service: PublicService; query: SlotQuery; slot: Slot;
}) {
  const back = slotHref(base, { service: service.id, barber: query.barber, invite: query.invite, from: londonDate(slot.starts_at), date: londonDate(slot.starts_at) });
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
          {query.invite && <input type="hidden" name="invite" value={query.invite} />}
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
