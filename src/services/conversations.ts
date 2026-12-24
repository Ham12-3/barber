import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import type postgres from "postgres";
import type { TransactionSql } from "postgres";
import type { Card, ChatMessage, ChatView, HandoverReason } from "@/core/chat";
import { asVisitor } from "@/db/context";
import { env } from "@/env";
import type { Later } from "./later";
import { deliver } from "./outbox";
import { linkForProposal, parseDetails, type Action } from "./proposals";
import { allowAttempt } from "./rate-limit";
import type { Result } from "./result";
import { hashToken } from "./secrets";

/** Longer than any reply can take. After this a crashed turn gives up its place. */
const TURN_SECONDS = 90;
/** Old turns beyond this are left out of what the AI is sent. */
const MOST_TURNS = 30;

/**
 * What is saved with a message. Cards point at a proposal and are filled in
 * from the database when read, so no private link is ever stored.
 */
export type SavedCard =
  | { kind: "proposal" | "done"; proposalId: string }
  | { kind: "code" }
  | { kind: "form" };
/** A message exactly as it was sent to, or came from, the AI. */
export type AiMessage = { role: "user" | "assistant"; content: unknown };
type ToolData = { cards?: SavedCard[]; turn?: AiMessage[] };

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
    select id, ai_paused as paused from app.conversations where session_token_hash = ${hashToken(token)}`);
  return row ?? null;
}

type Row = { id: string; author: ChatMessage["author"]; content: string; tool_data: ToolData | null; created_at: Date };

export async function readChat(shopId: string, conversationId: string, now: Date): Promise<ChatView> {
  return asVisitor(shopId, async (tx) => {
    const [conversation] = await tx<Omit<ChatView, "messages">[]>`
      select ai_paused as paused, coalesce(verified_until > ${now}, false) as verified,
             coalesce(turn_until > ${now}, false) as answering
      from app.conversations where id = ${conversationId}`;
    if (!conversation) throw new Error("The conversation is missing");
    return { ...conversation, messages: await readMessages(tx, shopId, conversationId, { links: true }) };
  });
}

/** Links are only for the person in the chat, so the owner's view leaves them out. */
export async function readMessages(
  tx: TransactionSql, shopId: string, conversationId: string, { links }: { links: boolean },
): Promise<ChatMessage[]> {
  const rows = await tx<Row[]>`
    select id, author, content, jsonb_build_object('cards', tool_data -> 'cards') as tool_data, created_at
    from app.messages where conversation_id = ${conversationId} order by position`;
  const cards = rows.flatMap((row) => row.tool_data?.cards ?? []);
  const ids = cards.flatMap((card) => ("proposalId" in card ? [card.proposalId] : []));
  // Owners may read bookings but not proposals, so their view skips these.
  const proposals = links && ids.length > 0 ? await tx<{ id: string; action: Action; details: unknown }[]>`
    select id, action, details from app.booking_proposals where id in ${tx(ids)}` : [];
  const byId = new Map(proposals.map((row) => [row.id, { ...row, details: parseDetails(row.details) }]));
  const fill = (card: SavedCard): Card[] => {
    if (!("proposalId" in card)) return [card];
    const proposal = byId.get(card.proposalId);
    if (!proposal) return [];
    const { action, details: { appointment, was, name } } = proposal;
    return card.kind === "proposal"
      ? [{ kind: "proposal", action, appointment, was, name }]
      : [{ kind: "done", action, appointment, link: linkForProposal(shopId, proposal) }];
  };
  return rows.map((row) => ({
    id: row.id, author: row.author, text: row.content, at: row.created_at.toISOString(),
    cards: (row.tool_data?.cards ?? []).flatMap(fill),
  }));
}

export type Turn = {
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

    const lastAnswer = rows.findLastIndex((row) => row.author === "ai");
    return {
      ok: true,
      turn: {
        id: turnId, verified: conversation.verified,
        history: rows.map((row) => row.tool_data?.turn ?? []).slice(-MOST_TURNS * 2).flat(),
        unseen: rows.slice(lastAnswer + 1).flatMap((row) =>
          row.author === "client" || row.author === "staff" ? [{ from: row.author, text: row.content }] : []),
      },
    };
  });
}

export type Reply = { text: string; cards: SavedCard[]; turn: AiMessage[] };

/** Saves the AI's answer and lets the next message in. */
export async function finishTurn(shopId: string, conversationId: string, turnId: string, reply: Reply, now: Date) {
  await asVisitor(shopId, async (tx) => {
    const [conversation] = await tx<{ paused: boolean }[]>`
      update app.conversations set turn_id = null, turn_until = null, last_message_at = ${now}
      where id = ${conversationId} and turn_id = ${turnId} returning ai_paused as paused`;
    // It took too long and another turn has started. Its proposals stay unshown.
    if (!conversation) return;
    // Handed to a person meanwhile, so the AI says nothing more. Anything it
    // had already done is still shown, because the client needs to know.
    const text = conversation.paused ? "" : reply.text;
    const cards = conversation.paused ? reply.cards.filter((card) => card.kind === "done") : reply.cards;
    if (!text && cards.length === 0) return;
    await insertMessage(tx, shopId, conversationId, "ai", text, { cards, turn: reply.turn });
    const shown = cards.flatMap((card) => (card.kind === "proposal" ? [card.proposalId] : []));
    if (shown.length > 0) await tx`update app.booking_proposals set shown_at = ${now} where id in ${tx(shown)}`;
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
) {
  // A flood of handovers still reaches the inbox, but not the owner's email.
  const email = await allowAttempt(shop.id, [{ purpose: "handover-email", who: shop.id, most: 10 }], 60, now);
  const queued = await asVisitor(shop.id, async (tx) => {
    const [changed] = await tx`
      update app.conversations set ai_paused = true, handover_reason = ${reason}, handover_at = ${now},
        last_message_at = ${now}
      where id = ${conversationId} and not ai_paused returning id`;
    if (!changed) return [];
    await insertMessage(tx, shop.id, conversationId, "system",
      `I've passed this to the team at ${shop.name}. They'll reply here, so keep this page open or come back to it. The assistant is off for now.`);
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
) {
  await tx`
    insert into app.messages (shop_id, conversation_id, author, content, tool_data, staff_user_id)
    values (${shopId}, ${conversationId}, ${author}, ${content},
            ${data ? tx.json(data as postgres.JSONValue) : null}, ${staffUserId ?? null})`;
}
