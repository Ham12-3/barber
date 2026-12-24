import "server-only";
import type { TransactionSql } from "postgres";
import { isClash, ownDiary } from "@/calendar/own-diary";
import type { ClientAnswer } from "@/calendar/port";
import type { Slot } from "@/core/availability";
import { asVisitor, beforeShop } from "@/db/context";
import { moveTarget } from "./move-target";
import { allowAttempt } from "./rate-limit";
import type { Result } from "./result";
import { hashToken } from "./secrets";

/**
 * What a client can do from a booking's private link. The link opens that one
 * booking only, and only a button press changes anything.
 */

export type LinkedBooking = {
  id: string;
  shop_id: string;
  shop_name: string;
  shop_slug: string;
  shop_address: string;
  service_id: string;
  service_name: string;
  barber_id: string;
  barber_name: string;
  name_on_booking: string;
  starts_at: Date;
  ends_at: Date;
  price_pence: number;
  status: "confirmed" | "completed" | "no_show" | "cancelled";
  cutoff_minutes: number;
  /** Still open, and not too close to the appointment to change. */
  can_change: boolean;
  /** Whether offers are switched on. Null unless this link proves whose email it is. */
  marketing: boolean | null;
};

/** Finds the shop first, because nothing can be read until one is chosen. */
async function shopOf(token: string): Promise<{ shopId: string; hash: string } | null> {
  const hash = hashToken(token);
  const [found] = await beforeShop((tx) => tx<{ id: string | null }[]>`
    select app.shop_id_for_booking_link(${hash}) as id`);
  return found?.id ? { shopId: found.id, hash } : null;
}

/** The one booking a private link opens, or null if the link is wrong or old. */
export async function findBookingByLink(token: string, now = new Date()): Promise<LinkedBooking | null> {
  const shop = await shopOf(token);
  return shop && asVisitor(shop.shopId, (tx) => read(tx, shop.hash, now));
}

async function read(tx: TransactionSql, hash: string, now: Date): Promise<LinkedBooking | null> {
  const [booking] = await tx<LinkedBooking[]>`
    select b.id, b.shop_id, shop.name as shop_name, shop.slug as shop_slug, shop.address as shop_address,
           b.service_id, s.name as service_name, b.barber_id, br.display_name as barber_name,
           b.name_on_booking, b.starts_at, b.ends_at, b.price_pence, b.status,
           shop.cancel_cutoff_minutes as cutoff_minutes,
           b.status = 'confirmed'
             and b.starts_at >= ${now}::timestamptz + make_interval(mins => shop.cancel_cutoff_minutes) as can_change,
           case when l.by_email and b.client_id is not null then coalesce((
             select granted from app.consent_records c
             where c.client_id = b.client_id and c.purpose = 'marketing_email'
             order by position desc limit 1), false) end as marketing
    from app.booking_links l
    join app.bookings b on b.id = l.booking_id
    join app.shops shop on shop.id = b.shop_id
    join app.services s on s.id = b.service_id
    join app.barbers br on br.id = b.barber_id
    where l.token_hash = ${hash} and l.expires_at > now()`;
  return booking ?? null;
}

type Problem = "not_found" | "not_open" | "too_late" | "too_many";
export type MoveByLink =
  | { ok: true }
  | { ok: false; error: "slot_taken"; next: Slot[] }
  | { ok: false; error: "price_changed"; pence: number }
  | { ok: false; error: Problem | "not_offered" };

/** Every move or cancellation sends an email, so there is a limit on both together. */
const allowed = (shopId: string, hash: string, now: Date) =>
  allowAttempt(shopId, [{ purpose: "booking-link", who: hash, most: 10 }], 60, now);

export async function moveByLink(
  token: string, to: { barberId: string; startsAt: Date; shownPence: number }, now: Date,
): Promise<MoveByLink> {
  const shop = await shopOf(token);
  if (!shop) return { ok: false, error: "not_found" };
  if (!(await allowed(shop.shopId, shop.hash, now))) return { ok: false, error: "too_many" };
  try {
    return await asVisitor(shop.shopId, async (tx) => {
      const before = await read(tx, shop.hash, now);
      if (!before) return { ok: false, error: "not_found" };
      await tx`select 1 from app.barbers where id in ${tx([before.barber_id, to.barberId])} order by id for update`;
      // Read again now that nobody else can change it.
      const booking = await read(tx, shop.hash, now);
      if (!booking || booking.barber_id !== before.barber_id) return { ok: false, error: "not_found" };
      if (booking.status !== "confirmed") return { ok: false, error: "not_open" };
      if (!booking.can_change) return { ok: false, error: "too_late" };
      // Pressing the button twice: it is already where they wanted it.
      if (booking.barber_id === to.barberId && booking.starts_at.getTime() === to.startsAt.getTime()) return { ok: true };
      const target = await moveTarget(tx, booking, to.barberId, to.startsAt, now);
      if (!target.ok) return target;
      if (target.slot.price_pence !== to.shownPence) {
        return { ok: false, error: "price_changed", pence: target.slot.price_pence };
      }
      const answer = await ownDiary(tx).changeForClient({ linkHash: shop.hash }, booking.id, now, target.slot);
      if (answer !== "ok") return { ok: false, error: known(answer) };
      await audit(tx, booking, "booking.moved");
      return { ok: true };
    });
  } catch (error) {
    if (!isClash(error)) throw error;
    return { ok: false, error: "slot_taken", next: [] };
  }
}

export async function cancelByLink(token: string, now: Date): Promise<Result<object, Problem>> {
  const shop = await shopOf(token);
  if (!shop) return { ok: false, error: "not_found" };
  if (!(await allowed(shop.shopId, shop.hash, now))) return { ok: false, error: "too_many" };
  return asVisitor(shop.shopId, async (tx) => {
    const booking = await read(tx, shop.hash, now);
    if (!booking) return { ok: false, error: "not_found" };
    if (booking.status === "cancelled") return { ok: true };
    const answer = await ownDiary(tx).changeForClient({ linkHash: shop.hash }, booking.id, now, null);
    if (answer !== "ok") return { ok: false, error: known(answer) };
    await audit(tx, booking, "booking.cancelled");
    return { ok: true };
  });
}

/**
 * Turns offers on or off. Only from a link sent to the client's own address, so
 * nobody can sign up, or opt out, someone else. The newest record counts, so an
 * opt-out works from the next moment.
 */
export async function setMarketing(
  token: string, granted: boolean, wording: string, now: Date,
): Promise<Result<object, "not_found">> {
  const shop = await shopOf(token);
  if (!shop) return { ok: false, error: "not_found" };
  return asVisitor(shop.shopId, async (tx) => {
    const booking = await read(tx, shop.hash, now);
    if (!booking || booking.marketing === null) return { ok: false, error: "not_found" };
    if (booking.marketing === granted) return { ok: true };
    await tx`
      insert into app.consent_records (shop_id, client_id, purpose, granted, wording, source)
      select shop_id, client_id, 'marketing_email', ${granted}, ${wording}, 'booking_link'
      from app.bookings where id = ${booking.id}`;
    return { ok: true };
  });
}

const known = (answer: Exclude<ClientAnswer, "ok">) => (answer === "not_verified" ? "not_found" : answer);

const audit = (tx: TransactionSql, booking: LinkedBooking, action: string) => tx`
  insert into app.audit_log (shop_id, actor_type, action, target_type, target_id)
  values (${booking.shop_id}, 'client', ${action}, 'booking', ${booking.id})`;
