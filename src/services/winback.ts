import "server-only";
import { randomUUID } from "node:crypto";
import type { TransactionSql } from "postgres";
import { londonDate } from "@/core/time";
import { judge, LONGEST_MESSAGE, QUIET_DAYS, type Regular, type Verdict } from "@/core/winback";
import { asStaff } from "@/db/context";
import { auditStaff } from "./audit";
import { linkToken } from "./links";
import type { Result } from "./result";
import { hashToken } from "./secrets";
import type { StaffScope } from "./shop";

/**
 * Finding regulars who have stopped coming, and messages to win them back. The
 * owner approves every message. The rules are checked when a draft is made,
 * when it is approved and again as it is sent.
 */

export type RegularRow = Regular & Verdict & { id: string; name: string };

/** Reads and judges one client, or everyone. The caller's own rights apply. */
export async function readRegulars(
  tx: TransactionSql, shopId: string, now: Date, only?: { clientId: string; exceptMessage?: string },
): Promise<RegularRow[]> {
  const [shop] = await tx<{ multiplier: number }[]>`
    select overdue_multiplier::float8 as multiplier from app.shops where id = ${shopId}`;
  if (!shop) return [];
  const rows = await tx<(Regular & { id: string; name: string })[]>`
    with visits as (
      select client_id, max(starts_at) as last,
             array_agg(distinct (starts_at at time zone 'Europe/London')::date::text
                       order by (starts_at at time zone 'Europe/London')::date::text) as dates
      from app.bookings
      where shop_id = ${shopId} and status = 'completed' and client_id is not null
        ${only ? tx`and client_id = ${only.clientId}` : tx``}
      group by client_id)
    select c.id, c.name, c.email is not null as has_email, coalesce(v.dates, '{}') as visits,
           -- One in the past that nobody has marked may have been a visit.
           exists (
             select 1 from app.bookings b
             where b.client_id = c.id and b.status = 'confirmed'
               and (b.ends_at > ${now} or v.last is null or b.starts_at > v.last)) as booked,
           coalesce((
             select granted from app.consent_records r
             where r.client_id = c.id and r.purpose = 'marketing_email'
             order by position desc limit 1), false) as consent,
           exists (
             select 1 from app.winback_messages w
             where w.client_id = c.id and w.quiet_until > ${now}
               and w.id is distinct from ${only?.exceptMessage ?? null}::uuid) as messaged,
           exists (
             select 1 from app.winback_messages w
             where w.client_id = c.id and w.dismissed_at > ${now}::timestamptz - make_interval(days => ${QUIET_DAYS})) as dismissed
    from app.clients c left join visits v on v.client_id = c.id
    where c.shop_id = ${shopId} and c.anonymised_at is null
      ${only ? tx`and c.id = ${only.clientId}` : tx`and v.client_id is not null`}
    order by c.name, c.id`;
  const today = londonDate(now);
  return rows.map((row) => ({ ...row, ...judge(row, today, shop.multiplier) }));
}

/** Overdue clients, longest overdue first. Leaves out anyone messaged or put off lately. */
export async function listOverdue(staff: StaffScope, now: Date): Promise<RegularRow[]> {
  const rows = await asStaff(staff.user_id, (tx) => readRegulars(tx, staff.shop_id, now));
  const late = (row: RegularRow) => (row.daysSince ?? 0) / (row.gapDays ?? 1);
  return rows
    .filter((row) => row.overdue && row.blocked !== "messaged" && row.blocked !== "dismissed")
    .sort((a, b) => late(b) - late(a));
}

export type WinbackMessage = {
  id: string;
  status: "draft" | "approved" | "sent" | "failed";
  text: string;
  written_by: "ai" | "template";
  sent_at: Date | null;
  /** Whether the email itself has gone. Null until it is approved. */
  delivery: "queued" | "sending" | "sent" | "failed" | "cancelled" | null;
  /** Booked through this message's own link, and not cancelled. */
  won: boolean;
};

/** The newest message for a client, unless it was put aside. */
export async function latestMessage(staff: StaffScope, clientId: string): Promise<WinbackMessage | null> {
  const [row] = await asStaff(staff.user_id, (tx) => tx<WinbackMessage[]>`
    select w.id, w.status, coalesce(w.final_text, w.draft) as text, w.written_by, w.sent_at,
           (select status from app.outbound_messages o where o.winback_message_id = w.id) as delivery,
           exists (select 1 from app.bookings b
             where b.winback_message_id = w.id and b.credited_to = 'winback' and b.status <> 'cancelled') as won
    from app.winback_messages w
    where w.client_id = ${clientId} and w.shop_id = ${staff.shop_id} and w.status <> 'dismissed'
    order by w.created_at desc limit 1`);
  return row ?? null;
}

export type DraftFacts = { shop: string; service: string | null; barber: string | null; weeksAway: number };

/**
 * What a message may be based on: never the client's name or email, so those
 * are not sent to the AI. Null if this client may not be messaged.
 */
export async function factsForDraft(staff: StaffScope, clientId: string, now: Date): Promise<DraftFacts | null> {
  return asStaff(staff.user_id, async (tx) => {
    const [client] = await readRegulars(tx, staff.shop_id, now, { clientId });
    if (!client || client.blocked !== null) return null;
    // Only what is still on offer, with whoever still works there.
    const [usual] = await tx<{ shop: string; service: string | null; barber: string | null }[]>`
      select shop.name as shop, (
        select s.name from app.bookings b join app.services s on s.id = b.service_id and s.active
        where b.client_id = ${clientId} and b.status = 'completed'
        group by s.name order by count(*) desc, s.name limit 1) as service, (
        select br.display_name from app.bookings b join app.barbers br on br.id = b.barber_id and br.active
        where b.client_id = ${clientId} and b.status = 'completed'
        group by br.id, br.display_name order by count(*) desc, br.display_name limit 1) as barber
      from app.shops shop where shop.id = ${staff.shop_id}`;
    return usual ? { ...usual, weeksAway: Math.round((client.daysSince ?? 0) / 7) } : null;
  });
}

/** Saves a draft. If one is already in hand it is kept, so two presses make one. */
export async function saveDraft(
  staff: StaffScope, clientId: string, draft: { text: string; by: "ai" | "template" }, now: Date,
): Promise<Result<object, "not_allowed">> {
  return asStaff(staff.user_id, async (tx) => {
    const [client] = await readRegulars(tx, staff.shop_id, now, { clientId });
    if (!client || client.blocked !== null) return { ok: false, error: "not_allowed" };
    const id = randomUUID();
    const [saved] = await tx`
      insert into app.winback_messages
        (id, shop_id, client_id, draft, written_by, link_token_hash, unsubscribe_hash, created_at)
      values (${id}, ${staff.shop_id}, ${clientId}, ${draft.text}, ${draft.by},
              ${hashToken(linkToken("winback-link", id))}, ${hashToken(linkToken("unsubscribe-link", id))}, ${now})
      on conflict (client_id) where status in ('draft', 'approved') do nothing returning id`;
    if (saved) await audit(tx, staff, "winback.drafted", id);
    return { ok: true };
  });
}

/** The owner's yes. Queues the email in the same transaction. */
export async function approveMessage(
  staff: StaffScope, messageId: string, text: string, now: Date,
): Promise<Result<object, "not_found" | "not_allowed">> {
  const final = text.trim();
  if (!final || final.length > LONGEST_MESSAGE) throw new RangeError("The message was not checked first");
  return asStaff(staff.user_id, async (tx) => {
    const [found] = await tx<{ client_id: string }[]>`
      select client_id from app.winback_messages where id = ${messageId} and shop_id = ${staff.shop_id}`;
    if (!found) return { ok: false, error: "not_found" };
    // The client first and the message second, as when it is sent.
    await tx`select 1 from app.clients where id = ${found.client_id} for no key update`;
    const [message] = await tx<{ status: string }[]>`
      select status from app.winback_messages where id = ${messageId} for update`;
    // Pressing the button twice sends once.
    if (message?.status === "approved" || message?.status === "sent") return { ok: true };
    if (message?.status !== "draft") return { ok: false, error: "not_found" };
    const [client] = await readRegulars(tx, staff.shop_id, now, { clientId: found.client_id });
    if (!client || client.blocked !== null) return { ok: false, error: "not_allowed" };
    await tx`
      update app.winback_messages set
        status = 'approved', final_text = ${final}, approved_by = ${staff.user_id}, approved_at = ${now}
      where id = ${messageId}`;
    await tx`
      insert into app.outbound_messages
        (shop_id, kind, client_id, winback_message_id, to_address, send_after, dedupe_key)
      select shop_id, 'winback', id, ${messageId}, email, ${now}, ${`winback:${messageId}`}
      from app.clients where id = ${found.client_id}`;
    await audit(tx, staff, "winback.approved", messageId);
    return { ok: true };
  });
}

/** "Not this time". Hides them for 30 days, and drops any draft. */
export async function dismissClient(
  staff: StaffScope, clientId: string, now: Date,
): Promise<Result<object, "not_found">> {
  return asStaff(staff.user_id, async (tx) => {
    const [client] = await tx`
      select 1 from app.clients
      where id = ${clientId} and shop_id = ${staff.shop_id} and anonymised_at is null for no key update`;
    if (!client) return { ok: false, error: "not_found" };
    const [dropped] = await tx<{ id: string }[]>`
      update app.winback_messages set status = 'dismissed', dismissed_at = ${now}
      where client_id = ${clientId} and shop_id = ${staff.shop_id} and status = 'draft' returning id`;
    if (!dropped) {
      await tx`
        insert into app.winback_messages (shop_id, client_id, draft, status, dismissed_at, created_at)
        values (${staff.shop_id}, ${clientId}, '', 'dismissed', ${now}, ${now})`;
    }
    await auditStaff(tx, {
      shopId: staff.shop_id, userId: staff.user_id, action: "winback.dismissed", target: { type: "client", id: clientId },
    });
    return { ok: true };
  });
}

/**
 * The last check, as the email is about to go. Returns the text, or null if it
 * must not be sent after all, for example because they have just opted out.
 */
export async function releaseMessage(
  tx: TransactionSql, shopId: string, messageId: string, now: Date,
): Promise<{ text: string; shop: { name: string; address: string; slug: string } } | null> {
  const [found] = await tx<{ client_id: string }[]>`
    select client_id from app.winback_messages where id = ${messageId}`;
  if (!found) return null;
  await tx`select 1 from app.clients where id = ${found.client_id} for no key update`;
  const [message] = await tx<{ status: string; final_text: string }[]>`
    select status, final_text from app.winback_messages
    where id = ${messageId} and status in ('approved', 'sent') for update`;
  if (!message) return null;
  const [client] = await readRegulars(tx, shopId, now, { clientId: found.client_id, exceptMessage: messageId });
  if (!client || client.blocked !== null) {
    if (message.status === "approved") {
      await tx`update app.winback_messages set status = 'failed' where id = ${messageId}`;
    }
    return null;
  }
  // Marked before it goes, so the database's 30 day limit applies first. If the
  // email service then fails, a retry finds it marked and tries again.
  if (message.status === "approved") {
    await tx`update app.winback_messages set status = 'sent', sent_at = ${now} where id = ${messageId}`;
  }
  const [shop] = await tx<{ name: string; address: string; slug: string }[]>`
    select name, address, slug from app.shops`;
  return shop ? { text: message.final_text, shop } : null;
}

const audit = (tx: TransactionSql, staff: StaffScope, action: string, id: string) =>
  auditStaff(tx, { shopId: staff.shop_id, userId: staff.user_id, action, target: { type: "winback_message", id } });
