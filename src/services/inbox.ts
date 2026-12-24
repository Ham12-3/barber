import "server-only";
import type { ChatMessage, HandoverReason } from "@/core/chat";
import { windowIsOpen } from "@/core/whatsapp";
import { asStaff } from "@/db/context";
import { auditStaff } from "./audit";
import { insertMessage, queueWhatsApp, readMessages } from "./conversations";
import type { StaffScope } from "./shop";

/** The owner's view of chats. The database shows barbers none of this. */

export type InboxRow = {
  id: string;
  channel: "web" | "whatsapp";
  waiting: boolean;
  reason: HandoverReason | null;
  last_message_at: Date;
  /** Known only once the client has proved who they are, or has booked. */
  name: string | null;
  /** What the client wrote last. */
  last_text: string;
};

const MOST_ROWS = 50;

/** Chats waiting for a person first, then the most recent. */
export async function listConversations(staff: StaffScope): Promise<InboxRow[]> {
  return asStaff(staff.user_id, (tx) => tx<InboxRow[]>`
    select c.id, c.channel, c.ai_paused as waiting, c.handover_reason as reason, c.last_message_at,
           coalesce(client.name, booked.name) as name,
           coalesce(last.content, '') as last_text
    from app.conversations c
    left join app.clients client on client.id = c.client_id
    left join lateral (
      select b.name_on_booking as name from app.bookings b
      where b.conversation_id = c.id order by b.created_at desc limit 1) booked on true
    left join lateral (
      select content from app.messages m where m.conversation_id = c.id and m.author = 'client'
      order by position desc limit 1) last on true
    where c.shop_id = ${staff.shop_id}
    order by c.ai_paused desc, c.last_message_at desc
    limit ${MOST_ROWS}`);
}

export async function countWaiting(staff: StaffScope): Promise<number> {
  const [row] = await asStaff(staff.user_id, (tx) => tx<{ count: number }[]>`
    select count(*)::integer as count from app.conversations where shop_id = ${staff.shop_id} and ai_paused`);
  return row?.count ?? 0;
}

export type InboxChat = Pick<InboxRow, "id" | "channel" | "waiting" | "reason" | "name"> & {
  /** On WhatsApp, a reply is only allowed for a day after the client last wrote. */
  can_reply: boolean;
  messages: ChatMessage[];
  bookings: { id: string; starts_at: Date; service: string }[];
};

export async function readConversation(staff: StaffScope, id: string, now = new Date()): Promise<InboxChat | null> {
  return asStaff(staff.user_id, async (tx) => {
    const [row] = await tx<(Omit<InboxChat, "messages" | "bookings" | "can_reply"> & { last_client_at: Date | null })[]>`
      select c.id, c.channel, c.last_client_at, c.ai_paused as waiting, c.handover_reason as reason,
             coalesce(client.name, (
               select b.name_on_booking from app.bookings b
               where b.conversation_id = c.id order by b.created_at desc limit 1)) as name
      from app.conversations c left join app.clients client on client.id = c.client_id
      where c.id = ${id} and c.shop_id = ${staff.shop_id}`;
    if (!row) return null;
    const { last_client_at, ...chat } = row;
    const can_reply = chat.channel === "web" || windowIsOpen(last_client_at, now);
    const bookings = await tx<InboxChat["bookings"]>`
      select b.id, b.starts_at, s.name as service from app.bookings b join app.services s on s.id = b.service_id
      where b.conversation_id = ${id} and b.shop_id = ${staff.shop_id} order by b.starts_at`;
    return { ...chat, can_reply, bookings, messages: await readMessages(tx, staff.shop_id, id, { links: false }) };
  });
}

/**
 * Sends a reply from the shop. Replying to a chat the AI has takes it over.
 * "too_late" means WhatsApp no longer allows it, and nothing was sent.
 */
export async function replyAsStaff(
  staff: StaffScope, id: string, text: string, now: Date,
): Promise<boolean | "too_late"> {
  return asStaff(staff.user_id, async (tx) => {
    const [chat] = await tx<{ channel: "web" | "whatsapp"; last_client_at: Date | null }[]>`
      select channel, last_client_at from app.conversations where id = ${id} and shop_id = ${staff.shop_id}`;
    const onPhone = chat?.channel === "whatsapp";
    if (onPhone && !windowIsOpen(chat.last_client_at, now)) return "too_late";
    const [found] = await tx`
      update app.conversations set
        handover_reason = case when ai_paused then handover_reason else 'taken_over' end,
        handover_at = coalesce(handover_at, ${now}), ai_paused = true, last_message_at = ${now}
      where id = ${id} and shop_id = ${staff.shop_id} returning id`;
    if (!found) return false;
    const message = await insertMessage(tx, staff.shop_id, id, "staff", text, undefined, staff.user_id);
    if (onPhone) await queueWhatsApp(tx, staff.shop_id, message, now);
    await audit(tx, staff, "conversation.replied", id);
    return true;
  });
}

/** Turns the assistant back on. It answers from the client's next message. */
export async function resumeAssistant(staff: StaffScope, id: string): Promise<boolean> {
  return asStaff(staff.user_id, async (tx) => {
    const [found] = await tx`
      update app.conversations set ai_paused = false, handover_reason = null, handover_at = null
      where id = ${id} and shop_id = ${staff.shop_id} and ai_paused returning id`;
    if (!found) return false;
    await insertMessage(tx, staff.shop_id, id, "system", "The assistant is back on.");
    await audit(tx, staff, "conversation.assistant_on", id);
    return true;
  });
}

const audit = (tx: Parameters<typeof auditStaff>[0], staff: StaffScope, action: string, id: string) =>
  auditStaff(tx, { shopId: staff.shop_id, userId: staff.user_id, action, target: { type: "conversation", id } });
