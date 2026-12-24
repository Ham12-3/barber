import "server-only";
import type { TransactionSql } from "postgres";
import { z } from "zod";
import { isClash, ownDiary } from "@/calendar/own-diary";
import type { ClientAnswer } from "@/calendar/port";
import type { Slot } from "@/core/availability";
import type { Appointment } from "@/core/chat";
import { londonDate } from "@/core/time";
import { asVisitor } from "@/db/context";
import { findAvailability } from "./availability";
import { bookingToken, bookOnline, nextFree } from "./bookings";
import type { Contact } from "./contact";
import { verifiedClient } from "./identity";
import { moveTarget, slotAt } from "./move-target";

/**
 * Changes asked for in chat, in two steps. The first saves exactly what the
 * client is about to be shown. The second acts on what was saved, and only
 * after it has been shown and the client has written again.
 */

const PROPOSAL_MINUTES = 30;

export type Chat = {
  shopId: string; conversationId: string; address: string; now: Date;
  /** Set for a WhatsApp chat: who a verified webhook says is writing. */
  whatsappUser?: string;
  /** WhatsApp only: the last message this turn answers. */
  upTo?: number;
};
export type Action = "book" | "move" | "cancel";

const appointment = z.object({
  service: z.string(), barber: z.string(), starts_at: z.string(), ends_at: z.string(), price_pence: z.number().int(),
}) satisfies z.ZodType<Appointment>;

/** What is saved in booking_proposals.details. */
const savedDetails = z.object({
  service_id: z.uuid(),
  barber_id: z.uuid(),
  appointment,
  was: appointment.nullable(),
  name: z.string().nullable(),
  /** Null for WhatsApp, where the chat itself says who it is for. */
  email: z.string().nullable(),
  whatsapp: z.object({ conversationId: z.uuid(), user: z.string() }).optional(),
});
export type ProposalDetails = z.infer<typeof savedDetails>;
export type Proposal = { id: string; action: Action; details: ProposalDetails };

type ProposeResult<Problem extends string> =
  | { ok: true; proposal: Proposal }
  | { ok: false; error: "slot_taken"; next: Slot[] }
  | { ok: false; error: Problem };

export async function proposeBooking(
  chat: Chat, input: { serviceId: string; barberId: string | null; startsAt: Date; name: string; email: string | null },
): Promise<ProposeResult<"not_offered">> {
  const { shopId, conversationId, whatsappUser, now } = chat;
  const free = await findAvailability(shopId, {
    serviceId: input.serviceId, barberId: input.barberId, from: londonDate(input.startsAt), days: 1,
  }, now);
  if (!free.ok) return free;
  const slot = slotAt(free.days, input.startsAt);
  if (!slot) return { ok: false, error: "slot_taken", next: await nextFree(shopId, input, now) };
  return asVisitor(shopId, async (tx) => ({
    ok: true,
    proposal: await save(tx, chat, "book", null, {
      service_id: input.serviceId, barber_id: slot.barber_id,
      appointment: await describe(tx, input.serviceId, slot), was: null, name: input.name,
      ...(whatsappUser ? { email: null, whatsapp: { conversationId, user: whatsappUser } } : { email: input.email }),
    }),
  }));
}

type OwnBooking = {
  id: string; service_id: string; barber_id: string; service: string; barber: string;
  starts_at: Date; ends_at: Date; price_pence: number; too_late: boolean;
};
type NotAllowed = "not_verified" | "not_found" | "too_late";

/** The verified client's upcoming bookings. Null until the chat is verified. */
export async function findOwnBookings(chat: Chat): Promise<OwnBooking[] | null> {
  return asVisitor(chat.shopId, (tx) => ownBookings(tx, chat));
}

async function ownBookings(tx: TransactionSql, { conversationId, now }: Chat, id?: string): Promise<OwnBooking[] | null> {
  const client = await verifiedClient(tx, conversationId, now);
  if (!client) return null;
  return tx<OwnBooking[]>`
    select b.id, b.service_id, b.barber_id, s.name as service, br.display_name as barber,
           b.starts_at, b.ends_at, b.price_pence,
           b.starts_at < ${now}::timestamptz + make_interval(mins => shop.cancel_cutoff_minutes) as too_late
    from app.bookings b
    join app.services s on s.id = b.service_id
    join app.barbers br on br.id = b.barber_id
    join app.shops shop on shop.id = b.shop_id
    where b.client_id = ${client} and b.status = 'confirmed' and b.starts_at > ${now}
      ${id ? tx`and b.id = ${id}` : tx``}
    order by b.starts_at`;
}

async function changeable(tx: TransactionSql, chat: Chat, id: string) {
  const found = await ownBookings(tx, chat, id);
  if (!found) return { ok: false, error: "not_verified" } as const;
  const [booking] = found;
  if (!booking) return { ok: false, error: "not_found" } as const;
  if (booking.too_late) return { ok: false, error: "too_late" } as const;
  return { ok: true, booking } as const;
}

/** Null for the barber keeps the same one. */
export async function proposeMove(
  chat: Chat, input: { bookingId: string; barberId: string | null; startsAt: Date },
): Promise<ProposeResult<NotAllowed | "not_offered" | "no_change">> {
  return asVisitor(chat.shopId, async (tx) => {
    const found = await changeable(tx, chat, input.bookingId);
    if (!found.ok) return found;
    const { booking } = found;
    const barberId = input.barberId ?? booking.barber_id;
    if (barberId === booking.barber_id && input.startsAt.getTime() === booking.starts_at.getTime()) {
      return { ok: false, error: "no_change" };
    }
    const target = await moveTarget(tx, booking, barberId, input.startsAt, chat.now);
    if (!target.ok) return target;
    return {
      ok: true,
      proposal: await save(tx, chat, "move", booking.id, {
        service_id: booking.service_id, barber_id: barberId,
        appointment: await describe(tx, booking.service_id, target.slot), was: summary(booking), name: null, email: null,
      }),
    };
  });
}

export async function proposeCancel(chat: Chat, bookingId: string): Promise<ProposeResult<NotAllowed>> {
  return asVisitor(chat.shopId, async (tx) => {
    const found = await changeable(tx, chat, bookingId);
    if (!found.ok) return found;
    const { booking } = found;
    return {
      ok: true,
      proposal: await save(tx, chat, "cancel", booking.id, {
        service_id: booking.service_id, barber_id: booking.barber_id, appointment: summary(booking),
        was: null, name: null, email: null,
      }),
    };
  });
}

type ConfirmProblem =
  | "unknown" | "not_shown" | "expired" | "refused" | "not_offered" | "price_changed"
  | Exclude<ClientAnswer, "ok">;
export type ConfirmResult =
  | { ok: true; proposal: Proposal }
  | { ok: false; error: "slot_taken"; next: Slot[] }
  | { ok: false; error: ConfirmProblem };

/** The second step. Every rule is checked again before anything changes. */
export async function confirmProposal(chat: Chat, action: Action, proposalId: string): Promise<ConfirmResult> {
  const { shopId, conversationId, now } = chat;
  const [row] = await asVisitor(shopId, (tx) => tx<
    { booking_id: string | null; details: unknown; shown_at: Date | null; expires_at: Date; used_at: Date | null }[]
  >`
    select booking_id, details, shown_at, expires_at, used_at from app.booking_proposals
    where id = ${proposalId} and conversation_id = ${conversationId} and action = ${action}`);
  if (!row) return { ok: false, error: "unknown" };
  const details = savedDetails.parse(row.details);
  const proposal: Proposal = { id: proposalId, action, details };
  if (row.used_at) return { ok: true, proposal };
  // Set only once the reply holding these details has been saved, which ends
  // the AI's turn. So by now the client has written something after seeing it.
  if (!row.shown_at) return { ok: false, error: "not_shown" };
  // On WhatsApp people can write while the AI is still working. A "yes" sent
  // before the details reached them agrees to nothing.
  if (chat.whatsappUser) {
    const [reply] = await asVisitor(shopId, (tx) => tx`
      select 1 from app.messages where conversation_id = ${conversationId} and author = 'client'
        and position <= ${chat.upTo ?? 0} and created_at > (select shown_at from app.booking_proposals where id = ${proposalId}) limit 1`);
    if (!reply) return { ok: false, error: "not_shown" };
  }
  if (row.expires_at <= now) return { ok: false, error: "expired" };

  if (action === "book") {
    const result = await bookOnline(shopId, { ...bookingRequest(proposal), chat: { conversationId, proposalId }, address: chat.address }, now);
    if (result.ok) return { ok: true, proposal };
    return result.error === "slot_taken" ? result : { ok: false, error: result.error };
  }

  const bookingId = row.booking_id;
  if (!bookingId) return { ok: false, error: "unknown" };
  const work = async (tx: TransactionSql): Promise<ConfirmResult> => {
    const found = await changeable(tx, chat, bookingId);
    if (!found.ok) return found;
    let to = null;
    if (action === "move") {
      const { barber_id } = details;
      await tx`select 1 from app.barbers where id in ${tx([found.booking.barber_id, barber_id])} order by id for update`;
      // Read again now that nobody else can change it.
      const locked = await changeable(tx, chat, bookingId);
      if (!locked.ok) return locked;
      const target = await moveTarget(tx, locked.booking, barber_id, new Date(details.appointment.starts_at), now);
      if (!target.ok) return target;
      if (target.slot.price_pence !== details.appointment.price_pence) return { ok: false, error: "price_changed" };
      to = target.slot;
    }
    if (chat.whatsappUser) await tx`select set_config('app.told_in_chat', 'yes', true)`;
    const answer = await ownDiary(tx).changeForClient({ conversationId }, bookingId, now, to);
    if (answer !== "ok") return { ok: false, error: answer };
    await tx`update app.booking_proposals set used_at = ${now} where id = ${proposalId}`;
    await tx`
      insert into app.audit_log (shop_id, actor_type, action, target_type, target_id)
      values (${shopId}, 'client', ${action === "move" ? "booking.moved" : "booking.cancelled"}, 'booking', ${bookingId})`;
    return { ok: true, proposal };
  };
  try {
    return await asVisitor(shopId, work);
  } catch (error) {
    if (!isClash(error)) throw error;
    return { ok: false, error: "slot_taken", next: [] };
  }
}

function bookingRequest({ id, details }: Proposal) {
  const contact: Contact | null = details.whatsapp ? { whatsapp: details.whatsapp }
    : details.email ? { email: details.email } : null;
  if (!details.name || !contact) throw new Error("A saved booking doesn't say who it is for");
  return {
    ...contact,
    serviceId: details.service_id, barberId: details.barber_id, startsAt: new Date(details.appointment.starts_at),
    shownPence: details.appointment.price_pence, name: details.name,
    marketingWording: null, formKey: id,
  };
}

/** The private link for a booking made in chat. Only for the person in that chat. */
export const linkForProposal = (shopId: string, proposal: Proposal) =>
  proposal.action === "book" ? `/b/${bookingToken(shopId, bookingRequest(proposal))}` : null;

export const parseDetails = (details: unknown): ProposalDetails => savedDetails.parse(details);

const summary = (booking: OwnBooking): Appointment => ({
  service: booking.service, barber: booking.barber, price_pence: booking.price_pence,
  starts_at: booking.starts_at.toISOString(), ends_at: booking.ends_at.toISOString(),
});

async function describe(tx: TransactionSql, serviceId: string, slot: Slot): Promise<Appointment> {
  const [service] = await tx<{ name: string }[]>`select name from app.services where id = ${serviceId}`;
  if (!service) throw new Error("The service is missing");
  return {
    service: service.name, barber: slot.barber_name, price_pence: slot.price_pence,
    starts_at: slot.starts_at.toISOString(), ends_at: slot.ends_at.toISOString(),
  };
}

async function save(
  tx: TransactionSql, chat: Chat, action: Action, bookingId: string | null, details: ProposalDetails,
): Promise<Proposal> {
  const [row] = await tx<{ id: string }[]>`
    insert into app.booking_proposals (shop_id, conversation_id, action, booking_id, details, expires_at)
    values (${chat.shopId}, ${chat.conversationId}, ${action}, ${bookingId}, ${tx.json(details)},
            ${new Date(chat.now.getTime() + PROPOSAL_MINUTES * 60_000)})
    returning id`;
  if (!row) throw new Error("The proposal was not saved");
  return { id: row.id, action, details };
}
