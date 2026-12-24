import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireOwner, type Staff } from "@/auth/session";
import { ActionForm, TextAreaField } from "@/components/action-form";
import { Details } from "@/components/details";
import { Notice } from "@/components/notice";
import { PageHeading, Section } from "@/components/page-heading";
import { Button } from "@/components/ui/button";
import { formatDate, formatTime } from "@/core/time";
import { LONGEST_MESSAGE, type Verdict } from "@/core/winback";
import { getClient, type ClientDetail } from "@/services/clients";
import { latestMessage, type WinbackMessage } from "@/services/winback";
import { approve, deleteData, dismiss, optOut, writeMessage } from "../actions";
import { daysAgo, everyDays } from "../words";

export const metadata: Metadata = { title: "Client" };

const reasons: Record<NonNullable<Verdict["blocked"]>, string> = {
  few_visits: "They need at least 3 visits before we can tell what's usual for them.",
  booked: "They have a booking to come, or one that hasn't been marked as done.",
  not_overdue: "They aren't overdue.",
  messaged: "They've had a win-back message in the last 30 days. That's the most we send.",
  dismissed: "You chose “not this time” in the last 30 days.",
  no_email: "We don't have an email for them.",
  no_consent: "They're overdue, but haven't said yes to offers and reminders, so we can't email them.",
};

export default async function ClientPage({ params }: PageProps<"/clients/[id]">) {
  const owner = await requireOwner();
  const id = z.uuid().safeParse((await params).id);
  const client = id.success ? await getClient(owner, id.data, new Date()) : null;
  if (!client) notFound();
  return (
    <main className="py-6">
      <PageHeading title={client.name} back={{ href: "/clients", label: "Clients" }} />
      <Details rows={[
        ["Email", <span key="email" className="break-all">{client.email ?? "None"}</span>],
        ...(client.whatsapp ? [["WhatsApp", client.whatsapp.startsWith("+") ? client.whatsapp : "Number hidden"] satisfies [string, string]] : []),
        ["Visits", client.visits.length],
        ["Last visit", client.daysSince === null ? "Never" : daysAgo(client.daysSince)],
        ["Usually comes", client.gapDays === null ? "Too soon to say" : everyDays(client.gapDays)],
        ["Next booking", client.next ? `${formatDate(client.next)}, ${formatTime(client.next)}` : "None"],
        ["Offers and reminders", client.consent ? "On" : "Off"],
      ]} />

      <WinBack owner={owner} client={client} />

      {client.consent && (
        <Section title="Offers and reminders" intro="If they ask you to stop, turn these off here. Only they can turn them back on.">
          <ActionForm action={optOut.bind(null, client.id)} submit="Turn off" variant="outline" />
        </Section>
      )}
      <Section title="Their data" intro="If they ask for a copy, download it and check it before you send it. A chat can mention other people.">
        <Button asChild variant="outline"><a href={`/clients/${client.id}/export`} download>Download their data</a></Button>
        <p className="mt-8 mb-4 text-muted-foreground">
          Deleting removes their name, email, chats and messages. Past bookings stay in the diary with no name.
        </p>
        <ActionForm
          action={deleteData.bind(null, client.id)} submit="Delete their data" variant="destructive"
          confirm={`Delete everything that says who ${client.name} is? This can't be undone.`}
        />
      </Section>
    </main>
  );
}

async function WinBack({ owner, client }: { owner: Staff; client: ClientDetail }) {
  const message = await latestMessage(owner, client.id);
  const allowed = client.blocked === null;
  if (message?.status === "draft") {
    return (
      <Section title="Win them back" intro={message.written_by === "ai"
        ? "The assistant wrote this. Read it and change anything you like."
        : "This is our standard wording. Change anything you like."}
      >
        {!allowed && client.blocked && <Notice strong>It can&apos;t be sent now. {reasons[client.blocked]}</Notice>}
        <ActionForm key={message.id} action={approve.bind(null, message.id)} submit="Approve and send" large>
          <TextAreaField name="text" label="Message" rows={7} defaultValue={message.text} required maxLength={LONGEST_MESSAGE} />
          <p className="text-sm text-muted-foreground">
            We add a booking link, your shop&apos;s name and address, and a link to stop these emails.
          </p>
        </ActionForm>
        <div className="mt-4"><NotThisTime client={client} /></div>
      </Section>
    );
  }
  return (
    <Section title="Win them back">
      {message && <Notice strong>{progress(message)}</Notice>}
      {allowed ? (
        <div className="flex flex-col gap-4">
          <p>The assistant writes a short message for you to check. Nothing is sent until you approve it.</p>
          <ActionForm action={writeMessage.bind(null, client.id)} submit="Write a message" large />
          <NotThisTime client={client} />
        </div>
      ) : client.blocked && <Notice>{reasons[client.blocked]}</Notice>}
      {client.blocked === "no_consent" && <div className="mt-4"><NotThisTime client={client} /></div>}
    </Section>
  );
}

const NotThisTime = ({ client }: { client: ClientDetail }) => (
  <ActionForm action={dismiss.bind(null, client.id)} submit="Not this time" variant="outline" />
);

function progress({ status, delivery, sent_at, won }: WinbackMessage): string {
  if (won) return "They booked from your message.";
  if (status === "failed") return "Your last message wasn't sent, because they had booked or opted out by then.";
  if (delivery === "failed") return "Your last message couldn't be delivered.";
  if (delivery === "sent" && sent_at) return `You sent a message on ${formatDate(sent_at)}. They haven't booked from it yet.`;
  return "Your message is on its way.";
}
