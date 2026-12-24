import "server-only";
import { asStaff } from "@/db/context";
import { auditStaff } from "./audit";
import type { Result } from "./result";
import type { StaffScope } from "./shop";

export type ServiceDetails = {
  name: string;
  description: string;
  duration_minutes: number;
  price_pence: number;
  active: boolean;
};
export type Service = ServiceDetails & { id: string; barber_count: number };

export async function listServices(staff: StaffScope): Promise<Service[]> {
  return asStaff(
    staff.user_id,
    (tx) => tx<Service[]>`
      select s.id, s.name, s.description, s.duration_minutes, s.price_pence, s.active,
             (select count(*)::integer from app.barber_services bs
              join app.barbers b on b.id = bs.barber_id
              where bs.service_id = s.id and b.active) as barber_count
      from app.services s
      where s.shop_id = ${staff.shop_id}
      order by s.active desc, s.sort_order, s.name`,
  );
}

/** Adds a service, or changes one. Bookings already made keep their price and length. */
export async function saveService(
  staff: StaffScope,
  id: string | null,
  input: ServiceDetails,
): Promise<Result<{ id: string }, "not_found" | "name_taken">> {
  return asStaff(staff.user_id, async (tx) => {
    // Two services with one name would leave clients, and the AI, guessing.
    const [twin] = await tx`
      select 1 from app.services
      where shop_id = ${staff.shop_id} and active and lower(name) = lower(${input.name})
        and id is distinct from ${id}::uuid`;
    if (twin && input.active) return { ok: false, error: "name_taken" };

    if (id) {
      const changed = await tx`
        update app.services set ${tx(input, "name", "description", "duration_minutes", "price_pence", "active")}
        where id = ${id} and shop_id = ${staff.shop_id} returning id`;
      if (changed.length === 0) return { ok: false, error: "not_found" };
      await auditStaff(tx, {
        shopId: staff.shop_id, userId: staff.user_id, action: "service.updated", target: { type: "service", id },
      });
      return { ok: true, id };
    }

    const [created] = await tx<{ id: string }[]>`
      insert into app.services (shop_id, name, description, duration_minutes, price_pence, active, sort_order)
      select ${staff.shop_id}, ${input.name}, ${input.description}, ${input.duration_minutes},
             ${input.price_pence}, ${input.active}, coalesce(max(sort_order) + 1, 0)
      from app.services where shop_id = ${staff.shop_id}
      returning id`;
    if (!created) throw new Error("The new service was not saved");
    // Everyone offers it to begin with. The owner can change that per barber.
    await tx`
      insert into app.barber_services (shop_id, barber_id, service_id)
      select shop_id, id, ${created.id} from app.barbers where shop_id = ${staff.shop_id} and active`;
    await auditStaff(tx, {
      shopId: staff.shop_id, userId: staff.user_id, action: "service.created",
      target: { type: "service", id: created.id },
    });
    return { ok: true, id: created.id };
  });
}
