import type { Metadata } from "next";
import { requireOwner } from "@/auth/session";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeading, Section } from "@/components/page-heading";
import { TimeOffRow } from "@/components/time-off-list";
import { londonDate } from "@/core/time";
import { listClosures } from "@/services/time-off";
import { createClosure, deleteClosure } from "../actions";

export const metadata: Metadata = { title: "Closed days" };

export default async function ClosuresPage() {
  const closures = await listClosures(await requireOwner());
  const today = londonDate(new Date());
  return (
    <main className="py-6">
      <PageHeading title="Closed days" back={{ href: "/settings", label: "Settings" }}>
        Nobody can book any barber on these days.
      </PageHeading>
      {closures.length === 0 && (
        <p className="rounded-lg border border-dashed p-5 text-muted-foreground">No closed days coming up.</p>
      )}
      <ul className="flex flex-col gap-2">
        {closures.map((item) => (
          <TimeOffRow key={item.group_id} startsAt={item.starts_at} endsAt={item.ends_at} reason={item.reason}>
            <ActionForm action={deleteClosure.bind(null, item.group_id)} submit="Reopen" variant="outline" />
          </TimeOffRow>
        ))}
      </ul>
      <Section title="Add closed days">
        <ActionForm action={createClosure} submit="Close the shop" resetOnSave>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="from" label="First day closed" type="date" min={today} required />
            <Field name="to" label="Last day closed" type="date" min={today} required />
          </div>
          <Field name="reason" label="Note (optional)" maxLength={120} />
        </ActionForm>
      </Section>
    </main>
  );
}
