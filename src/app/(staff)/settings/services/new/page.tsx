import type { Metadata } from "next";
import { requireOwner } from "@/auth/session";
import { PageHeading } from "@/components/page-heading";
import { ServiceForm } from "../service-form";

export const metadata: Metadata = { title: "Add a service" };

export default async function NewServicePage() {
  await requireOwner();
  return (
    <main className="py-6">
      <PageHeading title="Add a service" back={{ href: "/settings/services", label: "Services" }}>
        Every barber will offer it to begin with. You can change that on each barber&apos;s page.
      </PageHeading>
      <ServiceForm />
    </main>
  );
}
