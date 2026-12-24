import "server-only";
import { asVisitor, beforeShop } from "@/db/context";

// What anyone may see about a shop without signing in.

export type PublicShop = { id: string; slug: string; name: string; address: string };
export type PublicService = {
  id: string;
  name: string;
  description: string;
  /** Barbers can differ, so these are the lowest and highest. */
  least_pence: number;
  most_pence: number;
  least_minutes: number;
  most_minutes: number;
  barbers: { id: string; name: string }[];
};

/** The server turns the web address into a shop. Nothing else may choose one. */
export async function findPublicShop(slug: string): Promise<PublicShop | null> {
  const [found] = await beforeShop((tx) => tx<{ id: string | null }[]>`select app.shop_id_for_slug(${slug}) as id`);
  const id = found?.id;
  if (!id) return null;
  const [shop] = await asVisitor(id, (tx) => tx<PublicShop[]>`select id, slug, name, address from app.shops`);
  return shop ?? null;
}

/** Services someone can actually book: switched on, with at least one barber. */
export async function listPublicServices(shopId: string): Promise<PublicService[]> {
  return asVisitor(shopId, (tx) => tx<PublicService[]>`
    select s.id, s.name, s.description,
           min(coalesce(bs.price_pence, s.price_pence)) as least_pence,
           max(coalesce(bs.price_pence, s.price_pence)) as most_pence,
           min(coalesce(bs.duration_minutes, s.duration_minutes)) as least_minutes,
           max(coalesce(bs.duration_minutes, s.duration_minutes)) as most_minutes,
           json_agg(json_build_object('id', b.id, 'name', b.display_name)
                    order by b.sort_order, b.display_name) as barbers
    from app.services s
    join app.barber_services bs on bs.service_id = s.id
    join app.barbers b on b.id = bs.barber_id and b.active
    where s.active
    group by s.id
    order by s.sort_order, s.name`);
}
