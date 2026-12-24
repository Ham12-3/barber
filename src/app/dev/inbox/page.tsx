import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { KeepFresh } from "@/components/keep-fresh";
import { Notice } from "@/components/notice";
import { PageHeading } from "@/components/page-heading";
import { formatDate, formatTime } from "@/core/time";
import { isLocal } from "@/env";
import { readFakeInbox } from "@/messaging/fake";

export const metadata: Metadata = { title: "Development inbox", robots: { index: false } };

/**
 * Messages the fake provider "sent". It shows one-time codes, so it only exists
 * under "pnpm dev" with a database on this computer. A built app never has it.
 */
export default async function DevInboxPage() {
  if (process.env.NODE_ENV !== "development" || !isLocal) notFound();
  await connection();
  const messages = await readFakeInbox();
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-8">
      <KeepFresh seconds={5} />
      <PageHeading title="Development inbox">Nothing here was really sent. This page doesn&apos;t exist in production.</PageHeading>
      {messages.length === 0 && <Notice>No messages yet.</Notice>}
      <ul className="flex flex-col gap-3">
        {messages.slice(0, 50).map((message) => {
          const at = new Date(message.sentAt);
          return (
            <li key={message.id} className="rounded-lg border bg-card p-4">
              <p className="font-semibold">
                {message.channel === "email" ? message.subject : message.content.type === "text" ? "WhatsApp" : "WhatsApp template"}
              </p>
              <p className="text-sm text-muted-foreground">To {message.to}, {formatDate(at)}, {formatTime(at)}</p>
              <p className="mt-3 wrap-anywhere whitespace-pre-line">{message.channel === "email" ? message.body : message.preview}</p>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
