import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireOwner } from "@/auth/session";
import { PageHeading } from "@/components/page-heading";
import { listServices } from "@/services/menu";
import { ServiceForm } from "../service-form";

export const metadata: Metadata = { title: "Edit service" };

export default async function ServicePage({ params }: PageProps<"/settings/services/[id]">) {
  const owner = await requireOwner();
  const { id } = await params;
  const service = (await listServices(owner)).find((item) => item.id === id);
  if (!service) notFound();
  return (
    <main className="py-6">
      <PageHeading title={service.name} back={{ href: "/settings/services", label: "Services" }} />
      <ServiceForm service={service} />
    </main>
  );
}
