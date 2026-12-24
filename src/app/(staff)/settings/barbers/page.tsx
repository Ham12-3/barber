import type { Metadata } from "next";
import { requireOwner } from "@/auth/session";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeading, RowLink, Section } from "@/components/page-heading";
import { listBarbers, type BarberSummary } from "@/services/barbers";
import { createBarber } from "../actions";

export const metadata: Metadata = { title: "Barbers" };

function detail(barber: BarberSummary) {
  if (!barber.active) return "Not taking bookings";
  if (barber.days_worked === 0) return "Can't be booked yet: no working hours";
  if (barber.service_count === 0) return "Can't be booked yet: no services";
  return `${barber.days_worked} ${barber.days_worked === 1 ? "day" : "days"} a week`;
}

export default async function BarbersPage() {
  const barbers = await listBarbers(await requireOwner());
  return (
    <main className="py-6">
      <PageHeading title="Barbers" back={{ href: "/settings", label: "Settings" }} />
      {barbers.length === 0 && (
        <p className="rounded-lg border border-dashed p-5 text-muted-foreground">No barbers yet. Add your first one below.</p>
      )}
      <ul className="flex flex-col gap-2">
        {barbers.map((barber) => (
          <RowLink key={barber.id} href={`/settings/barbers/${barber.id}`} title={barber.display_name} detail={detail(barber)} />
        ))}
      </ul>
      <Section title="Add a barber" intro="You'll set their hours next.">
        <ActionForm action={createBarber} submit="Add barber">
          <Field name="display_name" label="Name clients will see" required maxLength={80} autoComplete="off" />
        </ActionForm>
      </Section>
    </main>
  );
}
