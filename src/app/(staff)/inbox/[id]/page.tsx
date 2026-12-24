import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireOwner } from "@/auth/session";
import { ActionForm, TextAreaField } from "@/components/action-form";
import { Bubble, Event } from "@/components/chat-messages";
import { KeepFresh } from "@/components/keep-fresh";
import { Notice } from "@/components/notice";
import { PageHeading } from "@/components/page-heading";
import { HANDOVER_REASONS, LONGEST_MESSAGE } from "@/core/chat";
import { formatDate, formatTime } from "@/core/time";
import { readConversation } from "@/services/inbox";
import { sendReply, turnAssistantOn } from "../actions";

export const metadata: Metadata = { title: "Chat" };

export default async function InboxChatPage({ params }: PageProps<"/inbox/[id]">) {
  const owner = await requireOwner();
  const id = z.uuid().safeParse((await params).id);
  const chat = id.success ? await readConversation(owner, id.data) : null;
  if (!chat) notFound();
  const from = { client: chat.name ?? "Visitor", ai: "AI assistant", staff: "You", system: "" };

  return (
    <main className="py-6">
      <KeepFresh seconds={10} />
      <PageHeading title={chat.name ?? "New visitor"} back={{ href: "/inbox", label: "Inbox" }}>
        {chat.waiting ? `${chat.reason ? HANDOVER_REASONS[chat.reason] : "Waiting"}. The assistant is off.` : "The assistant is answering."}
      </PageHeading>
      {chat.bookings.length > 0 && (
        <ul className="mb-6 flex flex-col gap-1">
          {chat.bookings.map((booking) => (
            <li key={booking.id}>
              <Link href={`/bookings/${booking.id}`} className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">
                {booking.service}, {formatDate(booking.starts_at)}, {formatTime(booking.starts_at)}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {chat.messages.length === 0 ? <Notice>No messages yet.</Notice> : (
        <div className="flex flex-col gap-4">
          {chat.messages.map((message) => {
            if (!message.text) return null;
            if (message.author === "system") {
              return <Event key={message.id}>{message.text}{message.undelivered && " (Not delivered)"}</Event>;
            }
            const at = new Date(message.at);
            return (
              <Bubble key={message.id} mine={message.author === "staff"} from={`${from[message.author]}, ${formatTime(at)}`}>
                {message.text}
                {message.undelivered && <span className="mt-1 block text-sm font-semibold">Not delivered</span>}
              </Bubble>
            );
          })}
        </div>
      )}
      <section aria-label="Reply" className="mt-8 border-t pt-6">
        {chat.can_reply ? (
          <>
            <ActionForm action={sendReply.bind(null, chat.id)} submit="Send reply" resetOnSave large>
              <TextAreaField name="text" label="Reply to the client" rows={3} maxLength={LONGEST_MESSAGE} required />
            </ActionForm>
            <p className="mt-3 text-sm text-muted-foreground">
              {!chat.waiting ? "Replying takes over the chat and turns the assistant off."
                : chat.channel === "whatsapp" ? "They get it on WhatsApp." : "They see it in the chat. No email is sent."}
            </p>
          </>
        ) : (
          <Notice strong>
            WhatsApp only allows a reply within 24 hours of their last message. You&apos;ll need to call them, or wait for them to write again.
          </Notice>
        )}
        {chat.waiting && (
          <div className="mt-6">
            <ActionForm action={turnAssistantOn.bind(null, chat.id)} submit="Turn the assistant back on" variant="outline" />
          </div>
        )}
      </section>
    </main>
  );
}
