import type { Metadata } from "next";
import Link from "next/link";
import { requireOwner } from "@/auth/session";
import { PageHeading, RowLink } from "@/components/page-heading";
import { Button } from "@/components/ui/button";
import { formatPence } from "@/core/money";
import { listServices, type Service } from "@/services/menu";

export const metadata: Metadata = { title: "Services" };

function detail(service: Service) {
  if (!service.active) return "Hidden from clients";
  if (service.barber_count === 0) return "No barber offers this yet";
  return `${service.duration_minutes} min, ${service.barber_count} ${service.barber_count === 1 ? "barber" : "barbers"}`;
}

export default async function ServicesPage() {
  const services = await listServices(await requireOwner());
  return (
    <main className="py-6">
      <PageHeading title="Services" back={{ href: "/settings", label: "Settings" }} />
      {services.length === 0 && (
        <p className="rounded-lg border border-dashed p-5 text-muted-foreground">
          No services yet. Add your first one so people can book.
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {services.map((service) => (
          <RowLink
            key={service.id} href={`/settings/services/${service.id}`} title={service.name}
            detail={detail(service)} aside={formatPence(service.price_pence)}
          />
        ))}
      </ul>
      <Button asChild className="mt-6"><Link href="/settings/services/new">Add a service</Link></Button>
    </main>
  );
}
