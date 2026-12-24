import type { Metadata } from "next";
import { requireOwner } from "@/auth/session";
import { ActionForm } from "@/components/action-form";
import { KeepFresh } from "@/components/keep-fresh";
import { Notice } from "@/components/notice";
import { PageHeading } from "@/components/page-heading";
import { formatDate, formatTime } from "@/core/time";
import { formatWanted } from "@/core/waitlist";
import { listWaitlist } from "@/services/waitlist";
import { remove } from "./actions";

export const metadata: Metadata = { title: "Waitlist" };

export default async function OwnerWaitlistPage() {
  const waiting = await listWaitlist(await requireOwner(), new Date());
  return (
    <main className="py-6">
      <KeepFresh seconds={30} />
      <PageHeading title="Waitlist" back={{ href: "/dashboard", label: "Diary" }}>
        When someone cancels or moves, the time is offered to one person at a time, longest wait first.
      </PageHeading>
      {waiting.length === 0 && <Notice>Nobody is waiting. Clients can join from your booking page.</Notice>}
      <ul className="flex flex-col gap-3">
        {waiting.map((person) => (
          <li key={person.id} className="rounded-lg border bg-card p-4">
            <h2 className="text-lg font-medium">{person.name}</h2>
            <p>{person.service} with {person.barber ?? "any barber"}</p>
            <p className="text-sm text-muted-foreground">{formatWanted(person.wanted)}</p>
            {person.offer && (
              <p className="mt-3 font-medium text-primary">
                Offered {formatDate(person.offer.starts_at)}, {formatTime(person.offer.starts_at)} with {person.offer.barber}.
                Held until {formatTime(person.offer.expires_at)}.
              </p>
            )}
            <div className="mt-4">
              <ActionForm
                action={remove.bind(null, person.id)} submit="Remove" variant="outline"
                confirm={`Take ${person.name} off the waitlist?`}
              />
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}
