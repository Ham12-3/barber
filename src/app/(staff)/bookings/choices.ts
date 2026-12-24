import "server-only";
import type { Staff } from "@/auth/session";
import { listPublicServices } from "@/services/public-shop";

/** Services this person can book. A barber sees only their own chair. */
export async function bookableBy(staff: Staff) {
  const services = await listPublicServices(staff.shop_id);
  if (staff.role === "owner") return services;
  return services
    .map((service) => ({ ...service, barbers: service.barbers.filter((barber) => barber.id === staff.barber_id) }))
    .filter((service) => service.barbers.length > 0);
}
