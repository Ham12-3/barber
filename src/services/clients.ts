import "server-only";
import { formatDate, formatTime, londonDate } from "@/core/time";
import { asStaff } from "@/db/context";
import { auditStaff } from "./audit";
import { suppressionHash } from "./consent";
import type { Result } from "./result";
import type { StaffScope } from "./shop";
import { readRegulars, type RegularRow } from "./winback";

/** The owner's view of clients. The database shows barbers none of this. */

export type ClientHit = { id: string; name: string; email: string | null };

/** Finds clients by part of their name, email or WhatsApp number. */
export async function findClients(staff: StaffScope, wanted: string): Promise<ClientHit[]> {
  return asStaff(staff.user_id, (tx) => tx<ClientHit[]>`
    select id, name, coalesce(email, (
      select address from app.client_channels ch where ch.client_id = c.id limit 1)) as email
    from app.clients c
    where shop_id = ${staff.shop_id} and anonymised_at is null
      and (strpos(lower(name || ' ' || coalesce(email, '')), lower(${wanted.trim()})) > 0
        or exists (select 1 from app.client_channels ch
          where ch.client_id = c.id and ch.address = ${asNumber(wanted)}))
    order by name, id limit 20`);
}

/** "07700 900001" becomes "+447700900001", as WhatsApp numbers are saved. */
const asNumber = (text: string) => text.replace(/[^\d+]/g, "").replace(/^0(?=[1-9])/, "+44");

export type ClientDetail = RegularRow & { email: string | null; whatsapp: string | null; next: Date | null };

export async function getClient(staff: StaffScope, id: string, now: Date): Promise<ClientDetail | null> {
  return asStaff(staff.user_id, async (tx) => {
    const [regular] = await readRegulars(tx, staff.shop_id, now, { clientId: id });
    const [more] = await tx<{ email: string | null; whatsapp: string | null; next: Date | null }[]>`
      select email, (
        select address from app.client_channels ch where ch.client_id = c.id and ch.channel = 'whatsapp' limit 1) as whatsapp, (
        select min(starts_at) from app.bookings b
        where b.client_id = c.id and b.status = 'confirmed' and b.ends_at > ${now}) as next
      from app.clients c where id = ${id} and shop_id = ${staff.shop_id}`;
    return regular && more ? { ...regular, ...more } : null;
  });
}

const when = (at: Date | null) => at && `${londonDate(at)} ${formatTime(at)}`;

/**
 * Everything held about one client, to give to them if they ask. Times are the
 * shop's own.
 */
export async function exportClient(staff: StaffScope, id: string, now: Date) {
  return asStaff(staff.user_id, async (tx) => {
    const [client] = await tx<{ name: string; email: string | null; created_at: Date }[]>`
      select name, email, created_at from app.clients
      where id = ${id} and shop_id = ${staff.shop_id} and anonymised_at is null`;
    if (!client) return null;
    const bookings = await tx<{
      starts_at: Date; ends_at: Date; status: string; price_pence: number; name_on_booking: string;
      service: string; barber: string; created_at: Date;
    }[]>`
      select b.starts_at, b.ends_at, b.status, b.price_pence, b.name_on_booking, s.name as service,
             br.display_name as barber, b.created_at
      from app.bookings b join app.services s on s.id = b.service_id join app.barbers br on br.id = b.barber_id
      where b.client_id = ${id} order by b.starts_at`;
    const waitlist = await tx<{
      name: string | null; service: string; barber: string | null; weekdays: number[];
      earliest_time: string; latest_time: string; from_date: string; to_date: string; status: string; created_at: Date;
    }[]>`
      select e.name, s.name as service, br.display_name as barber, e.weekdays, e.earliest_time, e.latest_time,
             e.from_date::text, e.to_date::text, e.status, e.created_at
      from app.waitlist_entries e join app.services s on s.id = e.service_id left join app.barbers br on br.id = e.barber_id
      where e.client_id = ${id} order by e.created_at`;
    const offers = await tx<{ starts_at: Date; status: string; created_at: Date }[]>`
      select o.starts_at, o.status, o.created_at from app.slot_offers o
      join app.waitlist_entries e on e.id = o.waitlist_entry_id where e.client_id = ${id} order by o.created_at`;
    const consent = await tx<{ granted: boolean; wording: string; source: string; created_at: Date }[]>`
      select granted, wording, source, created_at from app.consent_records where client_id = ${id} order by position`;
    const winback = await tx<{ status: string; text: string; sent_at: Date | null; created_at: Date }[]>`
      select status, coalesce(final_text, draft) as text, sent_at, created_at
      from app.winback_messages where client_id = ${id} order by created_at`;
    const emails = await tx<{ kind: string; channel: string; to_address: string; status: string; sent_at: Date | null }[]>`
      select kind, channel, to_address, status, sent_at from app.outbound_messages where client_id = ${id} order by created_at`;
    const channels = await tx<{ channel: string; address: string; verified_at: Date }[]>`
      select channel, address, verified_at from app.client_channels where client_id = ${id}`;
    const chat = await tx<{ conversation_id: string; author: string; content: string; created_at: Date }[]>`
      select conversation_id, author, content, created_at from app.messages
      where conversation_id in (select app.client_conversation_ids(${id})) and shop_id = ${staff.shop_id}
      order by conversation_id, position`;
    await auditStaff(tx, {
      shopId: staff.shop_id, userId: staff.user_id, action: "client.exported", target: { type: "client", id },
    });
    return {
      exported: `${formatDate(now)}, ${formatTime(now)}`,
      times_are: "Europe/London",
      client: { name: client.name, email: client.email, first_saved: when(client.created_at) },
      bookings: bookings.map(({ starts_at, ends_at, created_at, ...row }) => (
        { ...row, starts: when(starts_at), ends: when(ends_at), booked: when(created_at) })),
      waitlist: waitlist.map(({ created_at, ...row }) => ({ ...row, joined: when(created_at) })),
      waitlist_offers: offers.map((row) => ({ time_offered: when(row.starts_at), status: row.status, sent: when(row.created_at) })),
      marketing_choices: consent.map(({ created_at, ...row }) => ({ ...row, at: when(created_at) })),
      win_back_messages: winback.map(({ sent_at, created_at, ...row }) => ({ ...row, written: when(created_at), sent: when(sent_at) })),
      messages_sent: emails.map(({ sent_at, ...row }) => ({ ...row, sent: when(sent_at) })),
      other_contacts: channels.map(({ verified_at, ...row }) => ({ ...row, verified: when(verified_at) })),
      chats: [...Map.groupBy(chat, (row) => row.conversation_id).values()].map((rows) => rows.map((row) => (
        { at: when(row.created_at), from: row.author, text: row.content }))),
    };
  });
}

/** Removes everything that says who they are. This can't be undone. */
export async function deleteClient(
  staff: StaffScope, id: string,
): Promise<Result<object, "not_found" | "has_booking">> {
  return asStaff(staff.user_id, async (tx) => {
    const [client] = await tx<{ email: string | null }[]>`
      select email from app.clients where id = ${id} and shop_id = ${staff.shop_id}`;
    if (!client) return { ok: false, error: "not_found" };
    const [row] = await tx<{ answer: "ok" | "not_found" | "has_booking" }[]>`
      select app.delete_client_data(${id}, ${suppressionHash(staff.shop_id, client.email ?? "")}) as answer`;
    return !row || row.answer !== "ok" ? { ok: false, error: row?.answer === "has_booking" ? "has_booking" : "not_found" } : { ok: true };
  });
}
