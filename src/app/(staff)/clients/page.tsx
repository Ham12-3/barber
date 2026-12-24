import type { Metadata } from "next";
import { requireOwner } from "@/auth/session";
import { ActionForm, Field } from "@/components/action-form";
import { Notice } from "@/components/notice";
import { PageHeading, RowLink, Section } from "@/components/page-heading";
import { listOverdue, type RegularRow } from "@/services/winback";
import { find } from "./actions";
import { daysAgo, everyDays } from "./words";

export const metadata: Metadata = { title: "Clients" };

export default async function ClientsPage() {
  const overdue = await listOverdue(await requireOwner(), new Date());
  const ready = overdue.filter((client) => client.blocked === null);
  const others = overdue.filter((client) => client.blocked !== null);
  return (
    <main className="py-6">
      <PageHeading title="Clients">Regulars who are late for their usual visit, and everyone else.</PageHeading>
      <h2 className="mb-3 text-xl font-semibold">Overdue, and can be emailed</h2>
      {ready.length === 0 ? <Notice>Nobody right now.</Notice> : <Overdue clients={ready} />}
      {others.length > 0 && (
        <Section
          title="Overdue, but can't be emailed"
          intro="They haven't said yes to offers and reminders. They can turn them on from the link in any booking email."
        >
          <Overdue clients={others} />
        </Section>
      )}
      <Section title="Find a client">
        <ActionForm action={find} submit="Find">
          <Field name="wanted" label="Name or email, or a WhatsApp number" required maxLength={120} autoComplete="off" />
        </ActionForm>
      </Section>
    </main>
  );
}

function Overdue({ clients }: { clients: RegularRow[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {clients.map((client) => (
        <RowLink
          key={client.id} href={`/clients/${client.id}`} title={client.name}
          detail={`Last visit ${daysAgo(client.daysSince ?? 0)}. Usually ${everyDays(client.gapDays ?? 0)}.`}
        />
      ))}
    </ul>
  );
}
