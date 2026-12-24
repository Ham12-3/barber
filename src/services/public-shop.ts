import "server-only";
import type { DayHours } from "@/core/hours";
import { asVisitor, beforeShop } from "@/db/context";
import { readWeeks } from "./hours";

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
  barbers: { id: string; name: string; pence: number; minutes: number }[];
};

/** The server turns the web address into a shop. Nothing else may choose one. */
export async function findPublicShop(slug: string): Promise<PublicShop | null> {
  const [found] = await beforeShop((tx) => tx<{ id: string | null }[]>`select app.shop_id_for_slug(${slug}) as id`);
  return found?.id ? getPublicShop(found.id) : null;
}

/** When the server already knows which shop, for example from a WhatsApp number. */
export async function getPublicShop(id: string): Promise<PublicShop | null> {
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
           json_agg(json_build_object(
             'id', b.id, 'name', b.display_name,
             'pence', coalesce(bs.price_pence, s.price_pence),
             'minutes', coalesce(bs.duration_minutes, s.duration_minutes))
                    order by b.sort_order, b.display_name) as barbers
    from app.services s
    join app.barber_services bs on bs.service_id = s.id
    join app.barbers b on b.id = bs.barber_id and b.active
    where s.active
    group by s.id
    order by s.sort_order, s.name`);
}

export type ShopFacts = {
  name: string;
  address: string;
  notice_minutes: number;
  window_days: number;
  cutoff_minutes: number;
  barbers: { id: string; name: string; week: DayHours[] }[];
};

/** Opening hours and booking rules, for answering questions. */
export async function getShopFacts(shopId: string): Promise<ShopFacts> {
  return asVisitor(shopId, async (tx) => {
    const [shop] = await tx<Omit<ShopFacts, "barbers">[]>`
      select name, address, booking_notice_minutes as notice_minutes, booking_window_days as window_days,
             cancel_cutoff_minutes as cutoff_minutes
      from app.shops`;
    if (!shop) throw new Error("The shop is missing");
    const barbers = await tx<{ id: string; name: string }[]>`
      select id, display_name as name from app.barbers where active order by sort_order, display_name`;
    const weeks = await readWeeks(tx, barbers.map((barber) => barber.id));
    return { ...shop, barbers: barbers.map((barber) => ({ ...barber, week: weeks.get(barber.id) ?? [] })) };
  });
}
