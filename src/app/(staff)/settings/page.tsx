import type { Metadata } from "next";
import { requireOwner } from "@/auth/session";
import { PageHeading, RowLink } from "@/components/page-heading";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requireOwner();
  return (
    <main className="py-6">
      <PageHeading title="Settings" />
      <ul className="flex flex-col gap-2">
        <RowLink href="/settings/shop" title="Shop details" detail="Name, address and how far ahead people can book" />
        <RowLink href="/settings/services" title="Services" detail="What you offer, how long it takes and the price" />
        <RowLink href="/settings/barbers" title="Barbers" detail="Hours, time off, services and logins" />
        <RowLink href="/settings/closures" title="Closed days" detail="Bank holidays and days the whole shop is shut" />
      </ul>
    </main>
  );
}
