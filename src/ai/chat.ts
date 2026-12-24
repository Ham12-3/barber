import "server-only";
import { LONGEST_MESSAGE, type ChatProblem, type ChatView } from "@/core/chat";
import { suggest } from "@/core/suggestions";
import { hasAiBudget } from "@/services/ai-usage";
import {
  abandonTurn, findConversation, finishTurn, handOver, readChat, receiveMessage, startConversation,
} from "@/services/conversations";
import { checkCode } from "@/services/identity";
import type { Later } from "@/services/later";
import { listPublicServices, type PublicShop } from "@/services/public-shop";
import { allowAttempt } from "@/services/rate-limit";
import type { AskModel } from "./claude";
import { answer } from "./receptionist";
import type { ToolContext } from "./tools/tool";

export type Visitor = {
  shop: PublicShop;
  /** From the visitor's cookie. */
  token: string | undefined;
  address: string;
  now: Date;
  later: Later;
};

export type ChatResult = { ok: true; view: ChatView; newToken?: string } | { ok: false; error: ChatProblem };

/** Whether new chats can start. If not, clients get the booking form. */
export const chatIsOpen = async (ask: AskModel | null, shopId: string, now: Date) =>
  ask !== null && (await hasAiBudget(shopId, now));

/** Takes a client's message and, unless a person has the chat, answers it. */
export async function sendMessage(ask: AskModel | null, visitor: Visitor, text: string): Promise<ChatResult> {
  const { shop, address, now, later } = visitor;
  if (text.length > LONGEST_MESSAGE) throw new RangeError("The message is too long");
  let conversation = await findConversation(shop.id, visitor.token);
  const allowed = await allowAttempt(shop.id, [
    { purpose: "chat-address", who: address, most: 90 },
    ...(conversation ? [{ purpose: "chat", who: conversation.id, most: 45 }] : []),
  ], 60, now);
  // A whole shop's clients can share one address, so this is generous.
  const today = await allowAttempt(shop.id, [{ purpose: "chat-address-day", who: address, most: 300 }], 24 * 60, now);
  if (!allowed || !today) return { ok: false, error: "too_many" };
  // A chat with a person carries on even when the AI is off or over budget.
  if (!conversation?.paused && !(await chatIsOpen(ask, shop.id, now))) return { ok: false, error: "closed" };

  let newToken: string | undefined;
  if (!conversation) {
    const started = await startConversation(shop.id, now);
    newToken = started.token;
    conversation = { id: started.id, paused: false };
  }
  const { id } = conversation;
  const received = await receiveMessage(shop.id, id, text, now);
  if (!received.ok) return received;
  const { turn } = received;
  if (turn) {
    try {
      if (!ask) return { ok: false, error: "closed" };
      const context: ToolContext = {
        shop, shopId: shop.id, conversationId: id, address, now, later, cards: [], handedOver: false, freeTimes: [],
      };
      // Looked up first, so nothing can fail between a booking and showing it.
      const services = await listPublicServices(shop.id);
      const reply = await answer(ask, turn, text, context);
      const suggestions = suggest({
        reply: reply.text, freeTimes: context.freeTimes, services: services.map((service) => service.name),
        barbers: [...new Set(services.flatMap((service) => service.barbers.map((barber) => barber.name)))],
      });
      await finishTurn(shop.id, id, turn.id, { ...reply, suggestions }, now);
    } finally {
      // Does nothing after a normal finish.
      await abandonTurn(shop.id, id, turn.id);
    }
  }
  return { ok: true, view: await readChat(shop.id, id, now), newToken };
}

/** The chat this visitor already has, if any. */
export async function openChat(shopId: string, token: string | undefined, now: Date): Promise<ChatView | null> {
  const conversation = await findConversation(shopId, token);
  return conversation && readChat(shopId, conversation.id, now);
}

/** The "Ask for a person" button. It never depends on the AI. */
export async function askForPerson(visitor: Visitor): Promise<ChatResult> {
  const { shop, now, later } = visitor;
  const conversation = await findConversation(shop.id, visitor.token);
  if (!conversation) return { ok: false, error: "no_chat" };
  await handOver(shop, conversation.id, "asked_for_person", now, later);
  return { ok: true, view: await readChat(shop.id, conversation.id, now) };
}

export async function enterCode(visitor: Visitor, code: string): Promise<ChatResult> {
  const { shop, address, now } = visitor;
  const conversation = await findConversation(shop.id, visitor.token);
  if (!conversation) return { ok: false, error: "no_chat" };
  const result = await checkCode(shop.id, { conversationId: conversation.id, code, address }, now);
  if (!result.ok) return { ok: false, error: result.error === "wrong" ? "wrong_code" : "too_many" };
  return { ok: true, view: await readChat(shop.id, conversation.id, now) };
}
