import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Details } from "@/components/details";
import { PageHeading } from "@/components/page-heading";
import { Button } from "@/components/ui/button";
import { formatWanted } from "@/core/waitlist";
import { findWaitlistEntry } from "@/services/waitlist";
import { leave } from "./actions";

export const metadata: Metadata = {
  title: { absolute: "Your place on the waitlist" }, robots: { index: false, follow: false }, referrer: "no-referrer",
};

export default async function WaitingPage({ params }: PageProps<"/waiting/[token]">) {
  const { token } = await params;
  const entry = await findWaitlistEntry(token);
  if (!entry) notFound();
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-8">
      <PageHeading title={entry.waiting ? "You're on the waitlist" : "You're not on this waitlist"}>{entry.shop_name}</PageHeading>
      <Details rows={[
        ["Service", entry.service], ["Barber", entry.barber ?? "Any barber"], ["When", formatWanted(entry.wanted)],
      ]} />
      <div className="mt-8">
        {entry.waiting ? (
          <ActionForm action={leave.bind(null, token)} submit="Leave the waitlist" variant="outline" large />
        ) : (
          <Button asChild size="lg" className="w-full"><Link href={`/s/${entry.shop_slug}`}>Book a time</Link></Button>
        )}
      </div>
    </main>
  );
}
