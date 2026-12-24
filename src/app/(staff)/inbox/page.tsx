import type { Metadata } from "next";
import { requireOwner } from "@/auth/session";
import { KeepFresh } from "@/components/keep-fresh";
import { Notice } from "@/components/notice";
import { PageHeading, RowLink, Section } from "@/components/page-heading";
import { HANDOVER_REASONS } from "@/core/chat";
import { formatDate, formatTime, londonDate } from "@/core/time";
import { listConversations, type InboxRow } from "@/services/inbox";

export const metadata: Metadata = { title: "Inbox" };

export default async function InboxPage() {
  const chats = await listConversations(await requireOwner());
  const waiting = chats.filter((chat) => chat.waiting);
  const others = chats.filter((chat) => !chat.waiting);
  return (
    <main className="py-6">
      <KeepFresh seconds={20} />
      <PageHeading title="Inbox">Chats that need a person. The assistant stays quiet in these.</PageHeading>
      {waiting.length === 0 ? <Notice>Nobody is waiting.</Notice> : <Chats chats={waiting} />}
      {others.length > 0 && (
        <Section title="Handled by the assistant" intro="The most recent chats. You can step in at any time.">
          <Chats chats={others} />
        </Section>
      )}
    </main>
  );
}

function Chats({ chats }: { chats: InboxRow[] }) {
  const today = londonDate(new Date());
  const when = (at: Date) => (londonDate(at) === today ? formatTime(at) : formatDate(at));
  return (
    <ul className="flex flex-col gap-2">
      {chats.map((chat) => (
        <RowLink
          key={chat.id} href={`/inbox/${chat.id}`} title={chat.name ?? "New visitor"}
          detail={[chat.reason && HANDOVER_REASONS[chat.reason], preview(chat)].filter(Boolean).join(". ")}
          aside={when(chat.last_message_at)}
        />
      ))}
    </ul>
  );
}

const preview = ({ last_author, last_text }: InboxRow) => {
  const text = last_text.length > 80 ? `${last_text.slice(0, 80)}…` : last_text;
  return last_author === "staff" ? `You: ${text}` : last_author === "ai" ? `Assistant: ${text}` : text;
};
