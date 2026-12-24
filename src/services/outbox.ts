import "server-only";
import type { TransactionSql } from "postgres";
import {
  cancelledEmail, confirmedEmail, movedEmail, offerEmail, reminderEmail, waitlistEmail, winbackEmail, type Email,
} from "@/core/emails";
import { minutesOf } from "@/core/time";
import { asJob } from "@/db/context";
import { env } from "@/env";
import { messenger } from "@/messaging";
import { LINK_DAYS_AFTER, linkToken, linkUrl, winbackUrl } from "./links";
import { hashToken } from "./secrets";
import { releaseMessage } from "./winback";

/** Waits 1, 4, 9 ... minutes between tries, so about two hours in all. */
const MOST_ATTEMPTS = 8;
/** A message still being sent after this long belonged to a worker that died. */
const STUCK_MINUTES = 10;
const MOST_AT_ONCE = 50;

type Queued = {
  kind: string; to_address: string; subject: string; body: string; attempts: number;
  booking_id: string | null; slot_offer_id: string | null; waitlist_entry_id: string | null;
  winback_message_id: string | null;
};
const after = (now: Date, minutes: number) => new Date(now.getTime() + minutes * 60_000);

/** Sends everything that is due for one shop, oldest first. */
export async function deliverDue(shopId: string, now: Date): Promise<number> {
  const due = await asJob(shopId, (tx) => tx<{ id: string }[]>`
    select id from app.outbound_messages
    where status in ('queued', 'sending') and send_after <= ${now} and channel = 'email'
    order by send_after, created_at limit ${MOST_AT_ONCE}`);
  await deliver(shopId, due.map((row) => row.id), now);
  return due.length;
}

/**
 * Sends saved messages. Claiming each one first means two workers cannot both
 * send it.
 */
export async function deliver(shopId: string, messageIds: string[], now = new Date()): Promise<void> {
  for (const id of messageIds) {
    const [message] = await asJob(shopId, (tx) => tx<Queued[]>`
      update app.outbound_messages
      set status = 'sending', attempts = attempts + 1, send_after = ${after(now, STUCK_MINUTES)}
      where id = ${id} and channel = 'email' and attempts < ${MOST_ATTEMPTS}
        and (status = 'queued' or (status = 'sending' and send_after <= ${now}))
      returning kind, to_address, subject, body, attempts, booking_id, slot_offer_id, waitlist_entry_id, winback_message_id`);
    if (!message) continue;
    try {
      // A transaction of its own. Holding the message's row while reading the
      // booking could deadlock with someone changing that booking.
      const email = message.body
        ? { subject: message.subject, body: message.body } : await asJob(shopId, (tx) => write(tx, shopId, message, now));
      if (!email) {
        // Out of date by now, such as a reminder for a booking just cancelled.
        await asJob(shopId, (tx) => tx`update app.outbound_messages set status = 'cancelled' where id = ${id}`);
        continue;
      }
      const providerId = await messenger().send({
        shopId, channel: "email", to: message.to_address, subject: email.subject, body: email.body,
      });
      await asJob(shopId, (tx) => tx`
        update app.outbound_messages set status = 'sent', sent_at = ${now}, provider_message_id = ${providerId}
        where id = ${id}`);
    } catch (error) {
      console.error("A message was not sent", { id, error: error instanceof Error ? error.name : "unknown" });
      const next = message.attempts >= MOST_ATTEMPTS ? "failed" : "queued";
      await asJob(shopId, (tx) => tx`
        update app.outbound_messages set status = ${next}, send_after = ${after(now, message.attempts ** 2)}
        where id = ${id}`);
    }
  }
}

/** The email as it should read now, or null if there is no longer any point. */
async function write(tx: TransactionSql, shopId: string, message: Queued, now: Date): Promise<Email | null> {
  if (message.booking_id) return writeBooking(tx, message.kind, message.booking_id, now);
  if (message.slot_offer_id) return writeOffer(tx, message.slot_offer_id, now);
  if (message.waitlist_entry_id) return writeWaitlist(tx, message.waitlist_entry_id);
  if (message.winback_message_id) {
    const id = message.winback_message_id;
    const released = await releaseMessage(tx, shopId, id, now);
    return released && winbackEmail({
      ...released, link: winbackUrl(released.shop.slug, id), stopLink: linkUrl("unsubscribe-link", id),
    });
  }
  throw new Error(`Nothing to write for ${message.kind}`);
}

type AppointmentRow = {
  shop_name: string; shop_address: string; shop_slug: string;
  service: string; barber: string; starts_at: Date; ends_at: Date; price_pence: number;
};
const shopIn = (row: AppointmentRow) => ({ name: row.shop_name, address: row.shop_address });

async function writeBooking(tx: TransactionSql, kind: string, id: string, now: Date): Promise<Email | null> {
  const [row] = await tx<(AppointmentRow & { status: string; cutoff_minutes: number; asked: boolean })[]>`
    select shop.name as shop_name, shop.address as shop_address, shop.slug as shop_slug,
           shop.cancel_cutoff_minutes as cutoff_minutes,
           s.name as service, br.display_name as barber, b.starts_at, b.ends_at, b.price_pence, b.status,
           b.marketing_requested and not coalesce((
             select granted from app.consent_records c
             where c.client_id = b.client_id and c.purpose = 'marketing_email'
             order by position desc limit 1), false) as asked
    from app.bookings b
    join app.shops shop on shop.id = b.shop_id
    join app.services s on s.id = b.service_id
    join app.barbers br on br.id = b.barber_id
    where b.id = ${id}`;
  if (!row || row.starts_at <= now) return null;
  const shop = shopIn(row);
  if (kind === "booking_cancelled") {
    if (row.status !== "cancelled") return null;
    return cancelledEmail({ shop, appointment: row, bookLink: `${env.APP_URL}/s/${row.shop_slug}` });
  }
  if (row.status !== "confirmed") return null;

  const link = linkUrl("booking-email-link", id);
  await tx`
    insert into app.booking_links (shop_id, booking_id, token_hash, by_email, expires_at)
    select shop_id, id, ${hashToken(linkToken("booking-email-link", id))}, true,
           ends_at + make_interval(days => ${LINK_DAYS_AFTER})
    from app.bookings where id = ${id}
    on conflict (token_hash) do nothing`;
  const data = { shop, appointment: row, link, cutoffMinutes: row.cutoff_minutes };
  switch (kind) {
    case "booking_confirmed": return confirmedEmail({ ...data, askedForMarketing: row.asked });
    case "booking_moved": return movedEmail(data);
    case "booking_reminder": return reminderEmail(data);
    default: throw new Error(`Unknown kind of message: ${kind}`);
  }
}

async function writeOffer(tx: TransactionSql, id: string, now: Date): Promise<Email | null> {
  const [row] = await tx<(AppointmentRow & { expires_at: Date; entry: string })[]>`
    select shop.name as shop_name, shop.address as shop_address, shop.slug as shop_slug,
           s.name as service, br.display_name as barber, o.starts_at, o.ends_at, o.price_pence,
           o.expires_at, e.id as entry
    from app.slot_offers o
    join app.waitlist_entries e on e.id = o.waitlist_entry_id
    join app.shops shop on shop.id = o.shop_id
    join app.services s on s.id = e.service_id
    join app.barbers br on br.id = o.barber_id
    where o.id = ${id} and o.status = 'open' and o.expires_at > ${now}`;
  return row ? offerEmail({
    shop: shopIn(row), appointment: row, expiresAt: row.expires_at,
    link: linkUrl("offer-link", id), leaveLink: linkUrl("waitlist-link", row.entry),
  }) : null;
}

async function writeWaitlist(tx: TransactionSql, id: string): Promise<Email | null> {
  const [row] = await tx<{
    shop_name: string; shop_address: string; service: string; barber: string | null;
    weekdays: number[]; earliest_time: string; latest_time: string; from_date: string; to_date: string;
  }[]>`
    select shop.name as shop_name, shop.address as shop_address, s.name as service, br.display_name as barber,
           e.weekdays, e.earliest_time, e.latest_time, e.from_date::text, e.to_date::text
    from app.waitlist_entries e
    join app.shops shop on shop.id = e.shop_id
    join app.services s on s.id = e.service_id
    left join app.barbers br on br.id = e.barber_id
    where e.id = ${id} and e.status = 'waiting'`;
  return row ? waitlistEmail({
    shop: { name: row.shop_name, address: row.shop_address }, service: row.service, barber: row.barber,
    wanted: {
      weekdays: row.weekdays, earliest: minutesOf(row.earliest_time), latest: minutesOf(row.latest_time),
      from: row.from_date, to: row.to_date,
    },
    leaveLink: linkUrl("waitlist-link", id),
  }) : null;
}
