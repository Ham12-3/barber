import Link from "next/link";
import { ActionForm, Field, SelectField } from "@/components/action-form";
import { Notice } from "@/components/notice";
import { PageHeading } from "@/components/page-heading";
import { Button } from "@/components/ui/button";
import { slotQuery } from "@/core/slot-query";
import { addDays, londonDate } from "@/core/time";
import { getShopFacts, listPublicServices } from "@/services/public-shop";
import { requireShop } from "../shop";
import { submitWaitlist } from "./actions";
import { Weekdays } from "./weekdays";

export default async function WaitlistPage({ params, searchParams }: PageProps<"/s/[shopSlug]/waitlist">) {
  const shop = await requireShop((await params).shopSlug);
  const search = await searchParams;
  const book = `/s/${shop.slug}/book`;
  if (search.joined === "yes") return (
    <main className="py-6">
      <PageHeading title="You're on the waitlist" />
      <p>If a time opens that suits you, {shop.name} will email you. It&apos;s only held for a few minutes, so open the email when you see it.</p>
      <p className="mt-4 text-muted-foreground">This isn&apos;t a booking. We&apos;re emailing you a link to leave the list.</p>
      <Button asChild size="lg" variant="outline" className="mt-6 w-full"><Link href={book}>Back to booking</Link></Button>
    </main>
  );

  const query = slotQuery.parse(search);
  const [services, facts] = await Promise.all([listPublicServices(shop.id), getShopFacts(shop.id)]);
  const today = londonDate(new Date());
  const last = addDays(today, facts.window_days);
  const from = query.date && query.date >= today && query.date <= last ? query.date : today;
  const twoWeeks = addDays(from, 14);
  return (
    <main className="py-6">
      <PageHeading title="Join the waitlist" back={{ href: book, label: "Booking" }}>
        If someone cancels, we&apos;ll offer you their time by email.
      </PageHeading>
      {services.length === 0 ? <Notice>Online booking isn&apos;t open yet. Please contact the shop.</Notice> : (
        <ActionForm action={submitWaitlist.bind(null, shop.slug)} submit="Join the waitlist" large>
          <SelectField
            name="service" label="Service" defaultValue={query.service}
            options={services.map((service) => ({ value: service.id, label: service.name }))}
          />
          <SelectField
            name="barber" label="Barber" defaultValue={query.barber ?? ""}
            options={[{ value: "", label: "Any barber" }, ...facts.barbers.map((barber) => ({ value: barber.id, label: barber.name }))]}
          />
          <Weekdays />
          <div className="grid grid-cols-2 gap-4">
            <Field name="earliest" label="Start from" type="time" defaultValue="09:00" required />
            <Field name="latest" label="Start by" type="time" defaultValue="18:00" required />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Field name="from" label="First date" type="date" min={today} max={last} defaultValue={from} required />
            <Field name="to" label="Last date" type="date" min={today} max={last} defaultValue={twoWeeks < last ? twoWeeks : last} required />
          </div>
          <Field name="name" label="Your name" autoComplete="name" required maxLength={120} />
          <Field
            name="email" label="Email" type="email" autoComplete="email" inputMode="email" required maxLength={254}
            hint={`${shop.name} uses this to offer you a time.`}
          />
        </ActionForm>
      )}
    </main>
  );
}
