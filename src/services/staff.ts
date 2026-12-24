import "server-only";
import { asStaff } from "@/db/context";
import type { Database } from "@/db/types";

export type Membership = {
  shop_id: string;
  shop_name: string;
  role: Database["app"]["Enums"]["member_role"];
  barber_id: string | null;
  barber_name: string | null;
};

/** The signed-in person's shop, or null if they have not been added to one. */
export async function getMembership(userId: string): Promise<Membership | null> {
  const [row] = await asStaff(
    userId,
    (tx) => tx<Membership[]>`
      select m.shop_id, s.name as shop_name, m.role, m.barber_id, b.display_name as barber_name
      from app.shop_members m
      join app.shops s on s.id = m.shop_id
      left join app.barbers b on b.id = m.barber_id
      where m.user_id = ${userId}
      order by m.created_at
      limit 1`,
  );
  return row ?? null;
}
