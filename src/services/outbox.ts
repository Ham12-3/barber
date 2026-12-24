import "server-only";
import type { TransactionSql } from "postgres";
import {
  cancelledEmail, confirmedEmail, movedEmail, offerEmail, reminderEmail, waitlistEmail, winbackEmail, type Email,
} from "@/core/emails";
import { formatTime, minutesOf } from "@/core/time";
import { appointmentParams, cardText, noticeText, templateId, TEMPLATES, windowIsOpen, type Notice } from "@/core/whatsapp";
import { asJob } from "@/db/context";
import { env } from "@/env";
import { messenger, whatsapp } from "@/messaging";
import { SendError } from "@/messaging/messenger";
import { cardFiller, type SavedCard } from "./cards";
import { LINK_DAYS_AFTER, linkToken, linkUrl, oneClickUrl, winbackUrl } from "./links";
import { hashToken } from "./secrets";
import { releaseMessageCost, reserveMessageCost } from "./whatsapp-usage";
import { releaseMessage } from "./winback";

/** Waits 1, 4, 9 ... minutes between tries, so about two hours in all. */
const MOST_ATTEMPTS = 8;
/** A message still being sent after this long belonged to a worker that died. */
const STUCK_MINUTES = 10;
const MOST_AT_ONCE = 50;

type Queued = {
  id: string; channel: "email" | "whatsapp";
  kind: string; to_address: string; subject: string; body: string; attempts: number; client_id: string | null;
  booking_id: string | null; slot_offer_id: string | null; waitlist_entry_id: string | null;
  winback_message_id: string | null; message_id: string | null;
};
const after = (now: Date, minutes: number) => new Date(now.getTime() + minutes * 60_000);

/** Sends everything that is due for one shop, oldest first. */
export async function deliverDue(shopId: string, now: Date): Promise<number> {
  const due = await asJob(shopId, async (tx) => {
    // WhatsApp can't tell a repeat from a new message. If a worker died while
    // sending one, it may have gone, so it is never sent again.
    await tx`
      update app.outbound_messages set status = 'failed', failure = 'unknown'
      where channel = 'whatsapp' and status = 'sending' and send_after <= ${now}`;
    return tx<{ id: string }[]>`
      select id from app.outbound_messages
      where status in ('queued', 'sending') and send_after <= ${now}
      order by send_after, created_at limit ${MOST_AT_ONCE}`;
  });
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
      where id = ${id} and attempts < ${MOST_ATTEMPTS}
        and (status = 'queued' or (status = 'sending' and send_after <= ${now} and channel = 'email'))
      returning id, channel, kind, to_address, subject, body, attempts, client_id, booking_id, slot_offer_id,
        waitlist_entry_id, winback_message_id, message_id`);
    if (!message) continue;
    let sent = false;
    try {
      const providerId = await (message.channel === "email" ? sendEmail : sendWhatsApp)(shopId, message, now);
      sent = true;
      // Null means it is out of date by now, such as a reminder for a booking
      // just cancelled. News that it failed can arrive before this is saved.
      await asJob(shopId, async (tx) => {
        if (providerId === null) return tx`update app.outbound_messages set status = 'cancelled' where id = ${id}`;
        if (message.channel === "whatsapp" && message.message_id) await markShown(tx, message.message_id);
        return tx`
          update app.outbound_messages set status = 'sent', sent_at = ${now}, provider_message_id = ${providerId}
          where id = ${id} and status = 'sending'`;
      });
    } catch (error) {
      const why = error instanceof SendError ? error.reason : error instanceof Error ? error.name : "unknown";
      console.error(sent ? "A sent message was not marked as sent" : "A message was not sent", { id, error: why });
      // It has gone, so it must not go back in the queue. It stays as "sending"
      // until deliverDue gives up on it.
      if (sent && message.channel === "whatsapp") continue;
      const outcome = error instanceof SendError ? error.outcome : "later";
      const retry = message.attempts < MOST_ATTEMPTS && outcome !== "refused"
        // An email carries a key that stops a repeat. A WhatsApp message can't.
        && (outcome === "later" || message.channel === "email");
      await asJob(shopId, (tx) => tx`
        update app.outbound_messages set status = ${retry ? "queued" : "failed"}, failure = ${why.slice(0, 80)},
          send_after = ${after(now, message.attempts ** 2)}
        where id = ${id} and status = 'sending'`);
    }
  }
}

/** The client can now see these details, so a later message can agree to them. */
const markShown = (tx: TransactionSql, messageId: string) => tx`
  update app.booking_proposals set shown_at = clock_timestamp()
  where shown_at is null and id in (
    select (card ->> 'proposalId')::uuid from app.messages m, jsonb_array_elements(m.tool_data -> 'cards') card
    where m.id = ${messageId} and card ->> 'kind' = 'proposal')`;

// Each piece of reading below is a transaction of its own. Holding the message's
// row while reading the booking could deadlock with someone changing that booking.

async function sendEmail(shopId: string, message: Queued, now: Date): Promise<string | null> {
  const email = message.body ? { subject: message.subject, body: message.body, sender: "ChairFull" }
    : await asJob(shopId, async (tx) => {
      const written = await write(tx, shopId, message, now);
      const [shop] = await tx<{ name: string }[]>`select name from app.shops`;
      return written && { ...written, sender: shop?.name ?? "ChairFull" };
    });
  if (!email) return null;
  return messenger().send({
    shopId, channel: "email", ...email, to: message.to_address, key: message.id,
    ...(message.winback_message_id ? { unsubscribeUrl: oneClickUrl(message.winback_message_id) } : {}),
  });
}

async function sendWhatsApp(shopId: string, message: Queued, now: Date): Promise<string | null> {
  const sender = whatsapp();
  const written = await asJob(shopId, async (tx) => {
    const [number] = await tx<{ id: string }[]>`select phone_number_id as id from app.whatsapp_numbers`;
    const content = message.message_id
      ? await writeChat(tx, shopId, message.message_id) : await writeNotice(tx, message, now);
    return content && { ...content, from: number?.id };
  });
  if (!written) return null;
  if (!sender || !written.from) throw new SendError("refused", "not_connected");
  const { to, from, notice } = written;
  const open = windowIsOpen(written.lastClientAt, now);
  // Only a template we agreed with Meta may be sent after 24 hours.
  if (!open && !notice) throw new SendError("refused", "window_closed");
  const text = notice ? noticeText(notice, env.APP_URL) : written.text;
  const allowed = await reserveMessageCost(shopId, {
    id: message.id, to, category: open ? "service" : TEMPLATES[notice!.template].category, fromAssistant: written.fromAssistant,
  }, now);
  if (!allowed) throw new SendError("refused", "over_limit");
  try {
    return await sender.send({
      shopId, channel: "whatsapp", from, to, key: message.id, preview: text,
      content: open ? { type: "text", body: text }
        : { type: "template", name: templateId(notice!.template), params: notice!.params, linkEnd: notice!.linkEnd },
    });
  } catch (error) {
    // One that may have gone may also be charged for, so its cost stays.
    if (!(error instanceof SendError) || error.outcome !== "unknown") await releaseMessageCost(shopId, message.id);
    throw error;
  }
}

type WhatsAppMessage = {
  to: string; lastClientAt: Date | null; fromAssistant: boolean;
} & ({ text: string; notice?: undefined } | { text?: undefined; notice: Notice });

/** A message in a chat, with its boxes written out. */
async function writeChat(tx: TransactionSql, shopId: string, id: string): Promise<WhatsAppMessage | null> {
  const [row] = await tx<{
    content: string; author: string; tool_data: { cards?: SavedCard[] } | null; slug: string; to: string | null; last_client_at: Date | null;
  }[]>`
    select m.content, m.author, m.tool_data, shop.slug, c.whatsapp_to as to, c.last_client_at
    from app.messages m
    join app.conversations c on c.id = m.conversation_id
    join app.shops shop on shop.id = m.shop_id
    where m.id = ${id}`;
  if (!row?.to) return null;
  const cards = row.tool_data?.cards ?? [];
  const boxes = cards.flatMap(await cardFiller(tx, shopId, cards)).map((card) => cardText(card, env.APP_URL, row.slug));
  return {
    to: row.to, lastClientAt: row.last_client_at, fromAssistant: row.author === "ai",
    text: [row.content, ...boxes].filter(Boolean).join("\n\n"),
  };
}

/** News about a booking or the waitlist, to wherever the client is reached now. */
async function writeNotice(tx: TransactionSql, message: Queued, now: Date): Promise<WhatsAppMessage | null> {
  const [person] = await tx<{ to: string; last_client_at: Date | null }[]>`
    select dest.address as to, (
      select c.last_client_at from app.conversations c
      join app.client_channels ch on ch.provider_user_id = c.whatsapp_user and ch.channel = 'whatsapp'
      where ch.client_id = ${message.client_id}) as last_client_at
    from app.client_address(${message.client_id}) dest
    where dest.via = 'whatsapp' and dest.address is not null`;
  // They sent STOP, or the number now belongs to someone else.
  if (!person) return null;
  const notice = message.booking_id ? await bookingNotice(tx, message.kind, message.booking_id, now)
    : message.slot_offer_id ? await offerNotice(tx, message.slot_offer_id, now)
      : message.waitlist_entry_id ? await waitlistNotice(tx, message.waitlist_entry_id) : null;
  return notice && { to: person.to, lastClientAt: person.last_client_at, fromAssistant: false, notice };
}

async function bookingNotice(tx: TransactionSql, kind: string, id: string, now: Date): Promise<Notice | null> {
  const row = await readBooking(tx, id, now);
  if (!row || row.status !== (kind === "booking_cancelled" ? "cancelled" : "confirmed")) return null;
  const params = appointmentParams({ ...row, shop: row.shop_name });
  switch (kind) {
    case "booking_cancelled": return { template: kind, params, linkEnd: row.shop_slug };
    case "booking_confirmed": case "booking_moved": case "booking_reminder":
      return { template: kind, params, linkEnd: await saveBookingLink(tx, id, false) };
    default: throw new Error(`Unknown kind of message: ${kind}`);
  }
}

async function offerNotice(tx: TransactionSql, id: string, now: Date): Promise<Notice | null> {
  const row = await readOffer(tx, id, now);
  return row && {
    template: "slot_offer", linkEnd: linkToken("offer-link", id),
    params: [...appointmentParams({ ...row, shop: row.shop_name }), formatTime(row.expires_at)],
  };
}

async function waitlistNotice(tx: TransactionSql, id: string): Promise<Notice | null> {
  const row = await readEntry(tx, id);
  return row && {
    template: "waitlist_joined", linkEnd: linkToken("waitlist-link", id),
    params: [row.shop_name, row.service, row.barber ?? "any barber"],
  };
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

async function readBooking(tx: TransactionSql, id: string, now: Date) {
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
  return row && row.starts_at > now ? row : null;
}

/** Lets the link in a message open the booking. Returns its private part. */
async function saveBookingLink(tx: TransactionSql, id: string, byEmail: boolean): Promise<string> {
  const token = linkToken("booking-email-link", id);
  await tx`
    insert into app.booking_links (shop_id, booking_id, token_hash, by_email, expires_at)
    select shop_id, id, ${hashToken(token)}, ${byEmail}, ends_at + make_interval(days => ${LINK_DAYS_AFTER})
    from app.bookings where id = ${id}
    on conflict (token_hash) do nothing`;
  return token;
}

async function writeBooking(tx: TransactionSql, kind: string, id: string, now: Date): Promise<Email | null> {
  const row = await readBooking(tx, id, now);
  if (!row) return null;
  const shop = shopIn(row);
  if (kind === "booking_cancelled") {
    if (row.status !== "cancelled") return null;
    return cancelledEmail({ shop, appointment: row, bookLink: `${env.APP_URL}/s/${row.shop_slug}` });
  }
  if (row.status !== "confirmed") return null;

  await saveBookingLink(tx, id, true);
  const link = linkUrl("booking-email-link", id);
  const data = { shop, appointment: row, link, cutoffMinutes: row.cutoff_minutes };
  switch (kind) {
    case "booking_confirmed": return confirmedEmail({ ...data, askedForMarketing: row.asked });
    case "booking_moved": return movedEmail(data);
    case "booking_reminder": return reminderEmail(data);
    default: throw new Error(`Unknown kind of message: ${kind}`);
  }
}

async function readOffer(tx: TransactionSql, id: string, now: Date) {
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
  return row ?? null;
}

async function writeOffer(tx: TransactionSql, id: string, now: Date): Promise<Email | null> {
  const row = await readOffer(tx, id, now);
  return row ? offerEmail({
    shop: shopIn(row), appointment: row, expiresAt: row.expires_at,
    link: linkUrl("offer-link", id), leaveLink: linkUrl("waitlist-link", row.entry),
  }) : null;
}

async function readEntry(tx: TransactionSql, id: string) {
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
  return row ?? null;
}

async function writeWaitlist(tx: TransactionSql, id: string): Promise<Email | null> {
  const row = await readEntry(tx, id);
  return row ? waitlistEmail({
    shop: { name: row.shop_name, address: row.shop_address }, service: row.service, barber: row.barber,
    wanted: {
      weekdays: row.weekdays, earliest: minutesOf(row.earliest_time), latest: minutesOf(row.latest_time),
      from: row.from_date, to: row.to_date,
    },
    leaveLink: linkUrl("waitlist-link", id),
  }) : null;
}
