import "server-only";
import { randomUUID } from "node:crypto";
import type { TransactionSql } from "postgres";
import { isClash, ownDiary } from "@/calendar/own-diary";
import type { Slot } from "@/core/availability";
import { isOfferTime, MOST_TURNS, offerMinutes } from "@/core/offers";
import { formatTime, londonDate, minutesOf, weekdayOf } from "@/core/time";
import { asJob, asVisitor, beforeShop } from "@/db/context";
import { availabilityIn } from "./availability";
import { LINK_DAYS_AFTER, linkToken } from "./links";
import type { Result } from "./result";
import { hashToken } from "./secrets";

/**
 * The cancellation filler. Time given back by a booking is offered to one
 * person at a time, and held for them until they answer or the offer runs out.
 */

type Freed = { id: string; barber_id: string; starts_at: Date; ends_at: Date; booking_id: string };

/**
 * Locks are always taken in this order: the shop's offers, the barber, the
 * waitlist entry, then the offer. Any other order could deadlock.
 */
const oneAtATime = (tx: TransactionSql, shopId: string) =>
  tx`select pg_advisory_xact_lock(hashtextextended(${`offers:${shopId}`}, 0))`;

/** Ends offers that have run out, then makes the next offer for each freed slot. */
export async function advanceOffers(shopId: string, now: Date): Promise<void> {
  const waiting = await asJob(shopId, async (tx) => {
    await oneAtATime(tx, shopId);
    await tx`update app.slot_offers set status = 'expired' where status = 'open' and expires_at <= ${now}`;
    return tx<{ id: string }[]>`
      select id from app.freed_slots where done_at is null order by starts_at, created_at limit 200`;
  });
  for (const { id } of waiting) {
    try {
      await asJob(shopId, (tx) => advance(tx, shopId, id, now));
    } catch (error) {
      // Time off was added at the same moment. The next run sees it.
      if (!isClash(error)) throw error;
    }
  }
}

async function advance(tx: TransactionSql, shopId: string, freedId: string, now: Date): Promise<void> {
  // One at a time for each shop, so nobody gets two offers at once. The barber
  // is locked as for any booking, so the slot cannot go while we look.
  await oneAtATime(tx, shopId);
  const [freed] = await tx<Freed[]>`
    select id, barber_id, starts_at, ends_at, booking_id from app.freed_slots
    where id = ${freedId} and done_at is null for update`;
  if (!freed) return;
  const finish = () => tx`update app.freed_slots set done_at = ${now} where id = ${freed.id}`;
  await tx`select 1 from app.barbers where id = ${freed.barber_id} for update`;

  const turns = await tx<{ status: string }[]>`
    select status from app.slot_offers where freed_slot_id = ${freed.id}`;
  if (turns.some((turn) => turn.status === "open")) return;
  if (turns.length >= MOST_TURNS || turns.some((turn) => turn.status === "claimed")
    || offerMinutes(freed.ends_at, now, 1) === null) return void await finish();
  // It stays on public sale overnight, and is offered in the morning if still free.
  if (!isOfferTime(now)) return;

  const date = londonDate(freed.starts_at);
  const people = await tx<{
    id: string; client_id: string; service_id: string; earliest_time: string; latest_time: string;
    via: "email" | "whatsapp"; send_to: string; offer_minutes: number;
  }[]>`
    select e.id, e.client_id, e.service_id, e.earliest_time, e.latest_time, dest.via, dest.address as send_to, shop.offer_minutes
    from app.waitlist_entries e
    cross join lateral app.client_address(e.client_id) dest
    join app.shops shop on shop.id = e.shop_id
    where e.status = 'waiting' and dest.address is not null and (e.barber_id is null or e.barber_id = ${freed.barber_id})
      and ${weekdayOf(date)}::smallint = any (e.weekdays) and ${date}::date between e.from_date and e.to_date
      -- Not whoever just gave it up.
      and e.client_id is distinct from (select client_id from app.bookings where id = ${freed.booking_id})
      -- One turn each, and one offer at a time.
      and not exists (
        select 1 from app.slot_offers o join app.waitlist_entries oe on oe.id = o.waitlist_entry_id
        where oe.client_id = e.client_id and (o.status = 'open' or o.freed_slot_id = ${freed.id}))
      -- Not someone who is already in a chair then.
      and not exists (
        select 1 from app.bookings b
        where b.client_id = e.client_id and b.status = 'confirmed'
          and b.starts_at < ${freed.ends_at} and b.ends_at > ${freed.starts_at})
    order by e.created_at, e.id`;

  const free = new Map<string, Slot[]>();
  for (const person of people) {
    let slots = free.get(person.service_id);
    if (!slots) {
      const day = await availabilityIn(tx, {
        serviceId: person.service_id, barberId: freed.barber_id, from: date, days: 1,
      }, now);
      slots = day.ok ? day.days.flatMap((item) => item.slots) : [];
      free.set(person.service_id, slots);
    }
    const slot = bestSlot(slots, freed, person, now);
    const minutes = slot && offerMinutes(slot.starts_at, now, person.offer_minutes);
    if (!slot || !minutes) continue;
    // They may have left the list a moment ago.
    const [still] = await tx`
      select 1 from app.waitlist_entries where id = ${person.id} and status = 'waiting' for update`;
    if (!still) continue;

    const id = randomUUID();
    await tx`insert into app.slot_offers ${tx({
      id, shop_id: shopId, waitlist_entry_id: person.id, barber_id: slot.barber_id,
      starts_at: slot.starts_at, ends_at: slot.ends_at, price_pence: slot.price_pence,
      token_hash: hashToken(linkToken("offer-link", id)), round: turns.length + 1,
      expires_at: new Date(now.getTime() + minutes * 60_000),
      freed_slot_id: freed.id, freed_by_booking_id: freed.booking_id, created_at: now,
    })}`;
    await tx`
      insert into app.outbound_messages (shop_id, channel, kind, client_id, slot_offer_id, to_address, send_after, dedupe_key)
      values (${shopId}, ${person.via}, 'slot_offer', ${person.client_id}, ${id}, ${person.send_to}, ${now}, ${`slot_offer:${id}`})`;
    await tx`
      insert into app.audit_log (shop_id, actor_type, action, target_type, target_id)
      values (${shopId}, 'system', 'offer.made', 'slot_offer', ${id})`;
    return;
  }
  await finish();
}

/**
 * The start nearest to the freed time that uses some of it and suits them. A
 * longer service may start a little earlier, if that was free already.
 */
function bestSlot(
  slots: Slot[], freed: Freed, wants: { earliest_time: string; latest_time: string }, now: Date,
): Slot | undefined {
  const distance = (slot: Slot) => Math.abs(slot.starts_at.getTime() - freed.starts_at.getTime());
  return slots
    .filter((slot) => {
      const start = minutesOf(formatTime(slot.starts_at));
      return slot.starts_at < freed.ends_at && slot.ends_at > freed.starts_at
        && offerMinutes(slot.starts_at, now, 1) !== null
        && start >= minutesOf(wants.earliest_time) && start <= minutesOf(wants.latest_time);
    })
    .sort((a, b) => distance(a) - distance(b))[0];
}

export type OfferView = {
  shop_name: string; shop_slug: string; shop_address: string; service: string; barber: string;
  starts_at: Date; ends_at: Date; price_pence: number; expires_at: Date;
  state: "open" | "claimed" | "gone";
};

async function shopOf(token: string): Promise<{ shopId: string; hash: string } | null> {
  const hash = hashToken(token);
  const [found] = await beforeShop((tx) => tx<{ id: string | null }[]>`select app.shop_id_for_offer(${hash}) as id`);
  return found?.id ? { shopId: found.id, hash } : null;
}

/** What an offer's link shows. Looking changes nothing. */
export async function findOffer(token: string, now: Date): Promise<OfferView | null> {
  const shop = await shopOf(token);
  if (!shop) return null;
  const [offer] = await asVisitor(shop.shopId, (tx) => tx<OfferView[]>`
    select shop.name as shop_name, shop.slug as shop_slug, shop.address as shop_address,
           s.name as service, br.display_name as barber, o.starts_at, o.ends_at, o.price_pence, o.expires_at,
           case when o.status = 'claimed' then 'claimed'
                when o.status = 'open' and o.expires_at > ${now} then 'open' else 'gone' end as state
    from app.slot_offers o
    join app.waitlist_entries e on e.id = o.waitlist_entry_id
    join app.shops shop on shop.id = o.shop_id
    join app.services s on s.id = e.service_id
    join app.barbers br on br.id = o.barber_id
    where o.token_hash = ${shop.hash}`);
  return offer ?? null;
}

/**
 * Turns a held slot into a booking. Whether it is still theirs is decided here,
 * in the database, and never by whether the scheduled job has run.
 */
export async function claimOffer(
  token: string, now: Date,
): Promise<Result<{ shopId: string; bookingToken: string }, "not_found" | "gone">> {
  const shop = await shopOf(token);
  if (!shop) return { ok: false, error: "not_found" };
  const { shopId, hash } = shop;
  try {
    return await asVisitor(shopId, async (tx) => {
      const [offer] = await tx<{ id: string; barber_id: string; waitlist_entry_id: string }[]>`
        select id, barber_id, waitlist_entry_id from app.slot_offers where token_hash = ${hash}`;
      if (!offer) return { ok: false, error: "not_found" };
      await tx`select 1 from app.barbers where id = ${offer.barber_id} for update`;
      await tx`select 1 from app.waitlist_entries where id = ${offer.waitlist_entry_id} for update`;
      const [won] = await tx<{
        waitlist_entry_id: string; starts_at: Date; ends_at: Date; price_pence: number;
      }[]>`
        update app.slot_offers set status = 'claimed'
        -- The database's own clock too, in case this waited behind someone else.
        where id = ${offer.id} and status = 'open' and expires_at > greatest(${now}::timestamptz, clock_timestamp())
          and exists (select 1 from app.barbers where id = ${offer.barber_id} and active)
        returning waitlist_entry_id, starts_at, ends_at, price_pence`;
      if (!won) {
        // Pressing the button twice shows the same booking.
        const [booking] = await tx<{ id: string }[]>`
          select id from app.bookings where slot_offer_id = ${offer.id}`;
        return booking
          ? { ok: true, shopId, bookingToken: linkToken("booking-email-link", booking.id) }
          : { ok: false, error: "gone" };
      }
      const [entry] = await tx<{ client_id: string; service_id: string; name: string; by_email: boolean }[]>`
        update app.waitlist_entries e set status = 'fulfilled'
        from app.clients c where e.id = ${won.waitlist_entry_id} and c.id = e.client_id
        returning e.client_id, e.service_id, coalesce(e.name, c.name) as name, c.email is not null as by_email`;
      if (!entry) throw new Error("The offer has no waitlist entry");
      const id = await ownDiary(tx).add({
        shop_id: shopId, barber_id: offer.barber_id, service_id: entry.service_id, client_id: entry.client_id,
        starts_at: won.starts_at, ends_at: won.ends_at, price_pence: won.price_pence, name_on_booking: entry.name,
        source: "waitlist", credited_to: "waitlist", slot_offer_id: offer.id,
      });
      const bookingToken = linkToken("booking-email-link", id);
      // If the offer was emailed to them, this link proves the address too.
      await tx`
        insert into app.booking_links (shop_id, booking_id, token_hash, by_email, expires_at)
        values (${shopId}, ${id}, ${hashToken(bookingToken)}, ${entry.by_email},
                ${won.ends_at}::timestamptz + make_interval(days => ${LINK_DAYS_AFTER}))`;
      await tx`
        insert into app.audit_log (shop_id, actor_type, action, target_type, target_id)
        values (${shopId}, 'client', 'booking.created', 'booking', ${id})`;
      return { ok: true, shopId, bookingToken };
    });
  } catch (error) {
    if (!isClash(error)) throw error;
    return { ok: false, error: "gone" };
  }
}

/** Says no, so the next person hears sooner. They stay on the waitlist. */
export async function declineOffer(token: string): Promise<Result<{ shopId: string }, "not_found">> {
  const shop = await shopOf(token);
  if (!shop) return { ok: false, error: "not_found" };
  await asVisitor(shop.shopId, (tx) => tx`
    update app.slot_offers set status = 'declined' where token_hash = ${shop.hash} and status = 'open'`);
  return { ok: true, shopId: shop.shopId };
}
