import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import type postgres from "postgres";
import type { TransactionSql } from "postgres";
import { LONGEST_MESSAGE, type ChatMessage, type ChatView, type HandoverReason } from "@/core/chat";
import { ENQUIRIES, stillUseful, suggestForCards } from "@/core/suggestions";
import { asksToStop, whatsappHandover } from "@/core/whatsapp";
import { asVisitor } from "@/db/context";
import { env } from "@/env";
import { cardFiller, type SavedCard } from "./cards";
import type { Later } from "./later";
import { deliver } from "./outbox";
import { allowAttempt } from "./rate-limit";
import type { Result } from "./result";
import { hashToken } from "./secrets";

/** Longer than any reply can take. After this a crashed turn gives up its place. */
const TURN_SECONDS = 90;
/** Old turns beyond this are left out of what the AI is sent. */
const MOST_TURNS = 30;
/** A WhatsApp message whose answer keeps crashing goes to a person instead. */
const MOST_TRIES = 3;

/** A message exactly as it was sent to, or came from, the AI. */
export type AiMessage = { role: "user" | "assistant"; content: unknown };
type ToolData = { cards?: SavedCard[]; turn?: AiMessage[]; suggestions?: string[] };

/** The token lives only in the visitor's cookie. The database keeps a hash. */
export async function startConversation(shopId: string, now: Date): Promise<{ id: string; token: string }> {
  const token = randomBytes(32).toString("base64url");
  const [row] = await asVisitor(shopId, (tx) => tx<{ id: string }[]>`
    insert into app.conversations (shop_id, session_token_hash, last_message_at)
    values (${shopId}, ${hashToken(token)}, ${now}) returning id`);
  if (!row) throw new Error("The conversation was not saved");
  return { id: row.id, token };
}

export type Conversation = { id: string; paused: boolean };

export async function findConversation(shopId: string, token: string | undefined): Promise<Conversation | null> {
  if (!token) return null;
  const [row] = await asVisitor(shopId, (tx) => tx<Conversation[]>`
    select id, ai_paused as paused from app.conversations
    where session_token_hash = ${hashToken(token)} and channel = 'web'`);
  return row ?? null;
}

type Row = { id: string; author: ChatMessage["author"]; content: string; tool_data: ToolData | null; created_at: Date };
type ShownRow = Row & { undelivered: boolean };

export async function readChat(shopId: string, conversationId: string, now: Date): Promise<ChatView> {
  return asVisitor(shopId, async (tx) => {
    const [conversation] = await tx<Omit<ChatView, "messages" | "suggestions">[]>`
      select ai_paused as paused, coalesce(verified_until > ${now}, false) as verified,
             coalesce(turn_until > ${now}, false) as answering
      from app.conversations where id = ${conversationId}`;
    if (!conversation) throw new Error("The conversation is missing");
    const messages = await readMessages(tx, shopId, conversationId, { links: true });
    const [last] = await tx<{ author: string; suggestions: string[] | null }[]>`
      select author, tool_data -> 'suggestions' as suggestions from app.messages
      where conversation_id = ${conversationId} order by position desc limit 1`;
    const saved = !last ? ENQUIRIES : last.author !== "ai" ? []
      : suggestForCards(messages.at(-1)?.cards ?? []) ?? last.suggestions ?? [];
    const said = messages.flatMap((message) => (message.author === "client" ? [message.text] : []));
    return { ...conversation, messages, suggestions: conversation.paused ? [] : stillUseful(saved, said) };
  });
}

/** Links are only for the person in the chat, so the owner's view leaves them out. */
export async function readMessages(
  tx: TransactionSql, shopId: string, conversationId: string, { links }: { links: boolean },
): Promise<ChatMessage[]> {
  const rows = await tx<ShownRow[]>`
    select id, author, content, jsonb_build_object('cards', tool_data -> 'cards') as tool_data, created_at,
           exists (select 1 from app.outbound_messages o
             where o.message_id = m.id and o.status in ('failed', 'cancelled')) as undelivered
    from app.messages m where conversation_id = ${conversationId} order by position`;
  // Owners may read bookings but not proposals, so their view skips these.
  const fill = await cardFiller(tx, shopId, links ? rows.flatMap((row) => row.tool_data?.cards ?? []) : []);
  return rows.map((row) => ({
    id: row.id, author: row.author, text: row.content, at: row.created_at.toISOString(),
    cards: (row.tool_data?.cards ?? []).flatMap(fill), ...(row.undelivered ? { undelivered: true } : {}),
  }));
}

export type Turn = {
  /** WhatsApp only: the name we have for them, if they have booked before. */
  knownName?: string | null;
  id: string;
  verified: boolean;
  /** Everything the AI was sent and answered before, oldest first. */
  history: AiMessage[];
  /** Said since the AI last spoke, for example while a person had the chat. */
  unseen: { from: "client" | "staff"; text: string }[];
};

/**
 * Saves what the client wrote. If the AI should answer, it also takes the one
 * place in the queue, so two messages at once cannot start two replies.
 */
export async function receiveMessage(
  shopId: string, conversationId: string, text: string, now: Date,
): Promise<Result<{ turn: Turn | null }, "busy">> {
  return asVisitor(shopId, async (tx) => {
    const turnId = randomUUID();
    const [conversation] = await tx<{ paused: boolean; verified: boolean }[]>`
      update app.conversations set
        last_message_at = ${now},
        turn_id = case when ai_paused then null else ${turnId}::uuid end,
        turn_until = case when ai_paused then null else ${new Date(now.getTime() + TURN_SECONDS * 1000)}::timestamptz end
      where id = ${conversationId} and (turn_until is null or turn_until <= ${now})
      returning ai_paused as paused, coalesce(verified_until > ${now}, false) as verified`;
    if (!conversation) return { ok: false, error: "busy" };
    const rows = await tx<Row[]>`
      select id, author, content, tool_data, created_at from app.messages
      where conversation_id = ${conversationId} order by position`;
    await insertMessage(tx, shopId, conversationId, "client", text);
    if (conversation.paused) return { ok: true, turn: null };

    return { ok: true, turn: buildTurn(turnId, conversation.verified, rows) };
  });
}

function buildTurn(id: string, verified: boolean, before: Row[]): Turn {
  const lastAnswer = before.findLastIndex((row) => row.author === "ai");
  return {
    id, verified,
    history: before.map((row) => row.tool_data?.turn ?? []).slice(-MOST_TURNS * 2).flat(),
    unseen: before.slice(lastAnswer + 1).flatMap((row) =>
      row.author === "client" || row.author === "staff" ? [{ from: row.author, text: row.content }] : []),
  };
}

export type WaitingTurn = {
  turn: Turn;
  /** Meta's id for the person. */
  user: string;
  /** The last message this turn deals with. */
  upTo: number;
  lastClientAt: Date;
  /** Everything they have written since anyone answered, as one message. */
  text: string;
  /** The assistant hasn't said anything here lately, so it introduces itself. */
  greet: boolean;
};

/**
 * WhatsApp messages are saved as they arrive and answered afterwards, so people
 * can send several in a row. This takes the one place in the queue for whatever
 * is waiting. Null means there is nothing to do, or someone else is doing it.
 */
export async function takeWaitingTurn(shopId: string, conversationId: string, now: Date): Promise<WaitingTurn | "gave_up" | null> {
  return asVisitor(shopId, async (tx) => {
    const [chat] = await tx<{ paused: boolean; tries: number; answered_to: number; user: string; last_client_at: Date }[]>`
      select ai_paused as paused, answer_tries as tries, answered_to::float8 as answered_to, whatsapp_user as user, last_client_at
      from app.conversations
      where id = ${conversationId} and answer_due_at is not null and (turn_until is null or turn_until <= ${now})
      for update`;
    if (!chat) return null;
    const rows = await tx<(Row & { position: number })[]>`
      select id, author, content, tool_data, created_at, position::float8 as position from app.messages
      where conversation_id = ${conversationId} order by position`;
    const isWaiting = (row: Row & { position: number }) =>
      row.author === "client" && row.position > chat.answered_to && !asksToStop(row.content);
    const waiting = rows.filter(isWaiting);
    const upTo = rows.at(-1)?.position ?? 0;
    if (chat.paused || waiting.length === 0 || chat.tries >= MOST_TRIES) {
      await tx`
        update app.conversations set answer_due_at = null, answer_tries = 0, answered_to = ${upTo}
        where id = ${conversationId}`;
      return chat.tries >= MOST_TRIES && !chat.paused ? "gave_up" : null;
    }
    // The number they write from is their proof, so they are known at once.
    const [known] = await tx<{ id: string | null; name: string | null }[]>`
      select w.id, c.name from app.whatsapp_client(${conversationId}, null, ${now}) as w (id)
      left join app.clients c on c.id = w.id`;
    const turnId = randomUUID();
    await tx`
      update app.conversations set turn_id = ${turnId}, answer_tries = answer_tries + 1,
        turn_until = ${new Date(now.getTime() + TURN_SECONDS * 1000)}
      where id = ${conversationId}`;
    const before = rows.filter((row) => !isWaiting(row));
    const spoke = before.findLast((row) => row.author === "ai");
    return {
      turn: { ...buildTurn(turnId, Boolean(known?.id), before), knownName: known?.name ?? null },
      user: chat.user, upTo, lastClientAt: chat.last_client_at,
      text: waiting.map((row) => row.content).join("\n").slice(-LONGEST_MESSAGE * 2),
      greet: !spoke || now.getTime() - spoke.created_at.getTime() > 86_400_000,
    };
  });
}

export type Reply = { text: string; cards: SavedCard[]; turn: AiMessage[]; suggestions?: string[] };

/**
 * Saves the AI's answer and lets the next message in. On WhatsApp, "upTo" is the
 * last message it dealt with, so anything newer stays waiting.
 */
export async function finishTurn(
  shopId: string, conversationId: string, turnId: string, reply: Reply, now: Date, upTo?: number,
) {
  await asVisitor(shopId, async (tx) => {
    const [conversation] = await tx<{ paused: boolean; channel: "web" | "whatsapp" }[]>`
      update app.conversations set turn_id = null, turn_until = null, last_message_at = ${now}
        ${upTo === undefined ? tx`` : tx`, answer_tries = 0, answered_to = ${upTo}, answer_due_at = case when exists (
          select 1 from app.messages m where m.conversation_id = ${conversationId} and m.author = 'client'
            and m.position > ${upTo}) then answer_due_at end`}
      where id = ${conversationId} and turn_id = ${turnId} returning ai_paused as paused, channel`;
    // It took too long and another turn has started. Its proposals stay unshown.
    if (!conversation) return;
    // Handed to a person meanwhile, so the AI says nothing more. Anything it
    // had already done is still shown, because the client needs to know.
    const text = conversation.paused ? "" : reply.text;
    const cards = conversation.paused ? reply.cards.filter((card) => card.kind === "done") : reply.cards;
    if (!text && cards.length === 0) return;
    const id = await insertMessage(tx, shopId, conversationId, "ai", text, {
      cards, turn: reply.turn, ...(reply.suggestions ? { suggestions: reply.suggestions } : {}),
    });
    if (conversation.channel === "whatsapp") await queueWhatsApp(tx, shopId, id, now);
    const shown = cards.flatMap((card) => (card.kind === "proposal" ? [card.proposalId] : []));
    // On WhatsApp that waits until the message has gone. See deliver().
    if (shown.length > 0 && conversation.channel === "web") await tx`update app.booking_proposals set shown_at = ${now} where id in ${tx(shown)}`;
  });
}

/** Lets the next message in after an answer that crashed. */
export async function abandonTurn(shopId: string, conversationId: string, turnId: string) {
  await asVisitor(shopId, (tx) => tx`
    update app.conversations set turn_id = null, turn_until = null
    where id = ${conversationId} and turn_id = ${turnId}`);
}

/**
 * Passes the chat to the shop and silences the AI. The owner is emailed, with
 * nothing in the email that the client wrote.
 */
export async function handOver(
  shop: { id: string; name: string }, conversationId: string, reason: HandoverReason, now: Date, later: Later,
  /** WhatsApp only: what to say instead of the usual words. */
  words?: string,
) {
  // A flood of handovers still reaches the inbox, but not the owner's email.
  const email = await allowAttempt(shop.id, [{ purpose: "handover-email", who: shop.id, most: 10 }], 60, now);
  const queued = await asVisitor(shop.id, async (tx) => {
    const [changed] = await tx<{ channel: "web" | "whatsapp" }[]>`
      update app.conversations set ai_paused = true, handover_reason = ${reason}, handover_at = ${now},
        last_message_at = ${now}
      where id = ${conversationId} and not ai_paused returning channel`;
    if (!changed) return [];
    const onPhone = changed.channel === "whatsapp";
    const told = await insertMessage(tx, shop.id, conversationId, "system", onPhone
      ? words ?? whatsappHandover(shop.name)
      : `I've passed this to the team at ${shop.name}. They'll reply here, so keep this page open or come back to it. The assistant is off for now.`);
    if (onPhone) await queueWhatsApp(tx, shop.id, told, now);
    await tx`
      insert into app.audit_log (shop_id, actor_type, action, target_type, target_id)
      values (${shop.id}, 'system', 'conversation.handed_over', 'conversation', ${conversationId})`;
    if (!email) return [];
    return tx<{ id: string }[]>`
      select app.queue_owner_email(
        'handover', ${`A client is waiting for a reply at ${shop.name}`},
        ${`Someone in your ChairFull chat needs a person.\n\nRead it and reply here:\n${env.APP_URL}/inbox/${conversationId}\n\nThe assistant stays quiet in that chat until you turn it back on.`},
        ${`handover:${conversationId}:${now.getTime()}`}) as id`;
  });
  if (queued.length > 0) later(() => deliver(shop.id, queued.map((row) => row.id)));
}

export async function insertMessage(
  tx: TransactionSql, shopId: string, conversationId: string, author: ChatMessage["author"], content: string,
  data?: ToolData, staffUserId?: string,
): Promise<string> {
  const [row] = await tx<{ id: string }[]>`
    insert into app.messages (shop_id, conversation_id, author, content, tool_data, staff_user_id)
    values (${shopId}, ${conversationId}, ${author}, ${content},
            ${data ? tx.json(data as postgres.JSONValue) : null}, ${staffUserId ?? null})
    returning id`;
  if (!row) throw new Error("The message was not saved");
  return row.id;
}

/**
 * Sends a saved chat message over WhatsApp, in the same transaction. The text
 * and the number are read when it goes, so neither is kept twice.
 */
export async function queueWhatsApp(tx: TransactionSql, shopId: string, messageId: string, now: Date) {
  await tx`
    insert into app.outbound_messages (shop_id, channel, kind, message_id, to_address, send_after, dedupe_key)
    values (${shopId}, 'whatsapp', 'chat', ${messageId}, '', ${now}, ${`chat:${messageId}`})`;
}
