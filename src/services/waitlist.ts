import "server-only";
import { randomUUID } from "node:crypto";
import { hasPossibleDay, type Wanted } from "@/core/waitlist";
import { addDays, clockOf, londonDate, minutesOf } from "@/core/time";
import { asStaff, asVisitor, beforeShop } from "@/db/context";
import { auditStaff } from "./audit";
import { linkToken } from "./links";
import { allowAttempt } from "./rate-limit";
import type { Result } from "./result";
import { hashToken } from "./secrets";
import type { StaffScope } from "./shop";

/** People waiting for a time to open. Offers are made in offers.ts. */

const MOST_WAITING = 3;

export type JoinWaitlist = {
  serviceId: string;
  /** Null for any barber. */
  barberId: string | null;
  wanted: Wanted;
  name: string;
  /** Trimmed and in lower case. */
  email: string;
  address: string;
};

/**
 * Adds someone to the waitlist and emails them a way to leave. As with booking,
 * nobody has proved the email is theirs, so nothing is said about it and an
 * existing client's record is left alone.
 */
export async function joinWaitlist(
  shopId: string, input: JoinWaitlist, now: Date, by: "client" | "ai" = "client",
): Promise<Result<object, "refused" | "not_offered" | "bad_dates">> {
  const allowed = await allowAttempt(shopId, [
    { purpose: "waitlist-address", who: input.address, most: 20 },
    { purpose: "waitlist-email", who: input.email, most: 6 },
  ], 60, now);
  if (!allowed) return { ok: false, error: "refused" };

  return asVisitor(shopId, async (tx) => {
    // One change at a time for each email, so the limit below cannot be raced.
    await tx`select pg_advisory_xact_lock(hashtextextended(${`${shopId}:${input.email}`}, 0))`;
    const [offered] = await tx<{ window_days: number }[]>`
      select shop.booking_window_days as window_days
      from app.barber_services bs
      join app.barbers b on b.id = bs.barber_id and b.active
      join app.services s on s.id = bs.service_id and s.active
      join app.shops shop on shop.id = bs.shop_id
      where bs.service_id = ${input.serviceId} ${input.barberId ? tx`and b.id = ${input.barberId}` : tx``}
      limit 1`;
    if (!offered) return { ok: false, error: "not_offered" };

    const { weekdays, earliest, latest, from, to } = input.wanted;
    const today = londonDate(now);
    if (from < today || to < from || to > addDays(today, offered.window_days)
      || latest <= earliest || !hasPossibleDay(input.wanted)) return { ok: false, error: "bad_dates" };

    const [added] = await tx<{ id: string }[]>`
      insert into app.clients (shop_id, name, email) values (${shopId}, ${input.name}, ${input.email})
      on conflict (shop_id, email) do nothing returning id`;
    const [client] = added ? [added] : await tx<{ id: string }[]>`
      select id from app.clients where email = ${input.email}`;
    if (!client) throw new Error("The client was not saved");

    const row = {
      service_id: input.serviceId, barber_id: input.barberId, weekdays: [...new Set(weekdays)].sort(),
      earliest_time: clockOf(earliest), latest_time: clockOf(latest), from_date: from, to_date: to,
    };
    const [same] = await tx`
      select 1 from app.waitlist_entries
      where client_id = ${client.id} and status = 'waiting' and service_id = ${row.service_id}
        and barber_id is not distinct from ${row.barber_id} and weekdays = ${row.weekdays}::smallint[]
        and earliest_time = ${row.earliest_time} and latest_time = ${row.latest_time}
        and from_date = ${row.from_date} and to_date = ${row.to_date}`;
    // Pressing the button twice joins once.
    if (same) return { ok: true };
    const [waiting] = await tx<{ count: number }[]>`
      select count(*)::integer as count from app.waitlist_entries
      where client_id = ${client.id} and status = 'waiting' and to_date >= ${today}`;
    if ((waiting?.count ?? 0) >= MOST_WAITING) return { ok: false, error: "refused" };

    const id = randomUUID();
    await tx`
      insert into app.waitlist_entries
        (id, shop_id, client_id, name, token_hash, service_id, barber_id, weekdays,
         earliest_time, latest_time, from_date, to_date, created_at)
      values (${id}, ${shopId}, ${client.id}, ${input.name}, ${hashToken(linkToken("waitlist-link", id))},
              ${row.service_id}, ${row.barber_id}, ${row.weekdays}::smallint[],
              ${row.earliest_time}, ${row.latest_time}, ${row.from_date}, ${row.to_date}, ${now})`;
    await tx`
      insert into app.outbound_messages (shop_id, kind, client_id, waitlist_entry_id, to_address, send_after, dedupe_key)
      values (${shopId}, 'waitlist_joined', ${client.id}, ${id}, ${input.email}, ${now}, ${`waitlist_joined:${id}`})`;
    await tx`
      insert into app.audit_log (shop_id, actor_type, action, target_type, target_id)
      values (${shopId}, ${by}, 'waitlist.joined', 'waitlist_entry', ${id})`;
    return { ok: true };
  });
}

type EntryRow = {
  service: string; barber: string | null; weekdays: number[];
  earliest_time: string; latest_time: string; from_date: string; to_date: string;
};
export type WaitlistEntry = {
  shop_name: string; shop_slug: string; service: string; barber: string | null; waiting: boolean; wanted: Wanted;
};

const wantedIn = (row: EntryRow): Wanted => ({
  weekdays: row.weekdays, earliest: minutesOf(row.earliest_time), latest: minutesOf(row.latest_time),
  from: row.from_date, to: row.to_date,
});

async function shopOf(token: string): Promise<{ shopId: string; hash: string } | null> {
  const hash = hashToken(token);
  const [found] = await beforeShop((tx) => tx<{ id: string | null }[]>`
    select app.shop_id_for_waitlist_link(${hash}) as id`);
  return found?.id ? { shopId: found.id, hash } : null;
}

/** The place on the list that an emailed link opens. */
export async function findWaitlistEntry(token: string): Promise<WaitlistEntry | null> {
  const shop = await shopOf(token);
  if (!shop) return null;
  const [row] = await asVisitor(shop.shopId, (tx) => tx<
    (EntryRow & { shop_name: string; shop_slug: string; waiting: boolean })[]
  >`
    select shop.name as shop_name, shop.slug as shop_slug, s.name as service, br.display_name as barber,
           e.weekdays, e.earliest_time, e.latest_time, e.from_date::text, e.to_date::text,
           e.status = 'waiting' as waiting
    from app.waitlist_entries e
    join app.shops shop on shop.id = e.shop_id
    join app.services s on s.id = e.service_id
    left join app.barbers br on br.id = e.barber_id
    where e.token_hash = ${shop.hash}`);
  return row ? { ...row, wanted: wantedIn(row) } : null;
}

/** Leaves the list and lets go of any slot being held. Returns the shop, so the next person can be offered it. */
export async function leaveWaitlist(token: string): Promise<Result<{ shopId: string }, "not_found">> {
  const shop = await shopOf(token);
  if (!shop) return { ok: false, error: "not_found" };
  await asVisitor(shop.shopId, async (tx) => {
    const [entry] = await tx<{ id: string }[]>`
      update app.waitlist_entries set status = 'left' where token_hash = ${shop.hash} and status = 'waiting'
      returning id`;
    if (entry) await tx`
      update app.slot_offers set status = 'declined' where waitlist_entry_id = ${entry.id} and status = 'open'`;
  });
  return { ok: true, shopId: shop.shopId };
}

export type WaitingClient = {
  id: string; name: string; service: string; barber: string | null; wanted: Wanted;
  /** A slot being held for them now. */
  offer: { barber: string; starts_at: Date; expires_at: Date } | null;
};

/** Everyone waiting, in the order they joined. For the owner. */
export async function listWaitlist(staff: StaffScope, now: Date): Promise<WaitingClient[]> {
  const rows = await asStaff(staff.user_id, (tx) => tx<(EntryRow & {
    id: string; name: string; offer_barber: string | null; offer_starts: Date | null; offer_expires: Date | null;
  })[]>`
    select e.id, coalesce(e.name, c.name) as name, s.name as service, br.display_name as barber,
           e.weekdays, e.earliest_time, e.latest_time, e.from_date::text, e.to_date::text,
           ob.display_name as offer_barber, o.starts_at as offer_starts, o.expires_at as offer_expires
    from app.waitlist_entries e
    join app.clients c on c.id = e.client_id
    join app.services s on s.id = e.service_id
    left join app.barbers br on br.id = e.barber_id
    left join app.slot_offers o on o.waitlist_entry_id = e.id and o.status = 'open' and o.expires_at > ${now}
    left join app.barbers ob on ob.id = o.barber_id
    where e.shop_id = ${staff.shop_id} and e.status = 'waiting' and e.to_date >= ${londonDate(now)}
    order by e.created_at, e.id`);
  return rows.map((row) => ({
    id: row.id, name: row.name, service: row.service, barber: row.barber, wanted: wantedIn(row),
    offer: row.offer_barber && row.offer_starts && row.offer_expires
      ? { barber: row.offer_barber, starts_at: row.offer_starts, expires_at: row.offer_expires } : null,
  }));
}

export async function removeFromWaitlist(staff: StaffScope, id: string): Promise<Result<object, "not_found">> {
  return asStaff(staff.user_id, async (tx) => {
    const [entry] = await tx`
      update app.waitlist_entries set status = 'left'
      where id = ${id} and shop_id = ${staff.shop_id} and status = 'waiting' returning id`;
    if (!entry) return { ok: false, error: "not_found" };
    await tx`update app.slot_offers set status = 'withdrawn' where waitlist_entry_id = ${id} and status = 'open'`;
    await auditStaff(tx, {
      shopId: staff.shop_id, userId: staff.user_id, action: "waitlist.removed", target: { type: "waitlist_entry", id },
    });
    return { ok: true };
  });
}
