import "server-only";
import { whatsappGreeting, whatsappOff, windowIsOpen } from "@/core/whatsapp";
import { asJob } from "@/db/context";
import { env } from "@/env";
import { abandonTurn, finishTurn, handOver, takeWaitingTurn } from "@/services/conversations";
import type { Later } from "@/services/later";
import { deliverDue } from "@/services/outbox";
import { getPublicShop, type PublicShop } from "@/services/public-shop";
import { allowAttempt } from "@/services/rate-limit";
import { canAssistantSend } from "@/services/whatsapp-usage";
import { chatIsOpen } from "./chat";
import type { AskModel } from "./claude";
import { answer } from "./receptionist";

const MOST_ROUNDS = 3;
/** Long enough that whoever took the message has surely stopped. */
const OVERDUE_MS = 60_000;

/**
 * Answers whatever is waiting in one WhatsApp chat, then anything that arrived
 * meanwhile. If it crashes, the message stays waiting for the scheduled job.
 */
export async function answerWaiting(
  ask: AskModel | null, shopId: string, conversationId: string, clock: () => Date, later: Later,
): Promise<void> {
  const shop = await getPublicShop(shopId);
  if (!shop) return;
  for (let round = 0; round < MOST_ROUNDS; round += 1) {
    const now = clock();
    const waiting = await takeWaitingTurn(shopId, conversationId, now);
    if (!waiting) return;
    const pass = () => handOver(shop, conversationId, "assistant_off", now, later, off(shop));
    if (waiting === "gave_up") return pass();

    const { turn, user, upTo } = waiting;
    const done = (reply: Parameters<typeof finishTurn>[3]) => finishTurn(shopId, conversationId, turn.id, reply, now, upTo);
    try {
      const allowed = windowIsOpen(waiting.lastClientAt, now)
        && await allowAttempt(shopId, [{ purpose: "chat", who: conversationId, most: 45 }], 60, now)
        // So nobody can use up the shop's month by themselves.
        && await allowAttempt(shopId, [{ purpose: "chat-day", who: conversationId, most: 60 }], 24 * 60, now)
        && await canAssistantSend(shopId, now);
      if (!ask || !allowed || !(await chatIsOpen(ask, shopId, now))) {
        await pass();
        return await done({ text: "", cards: [], turn: [] });
      }
      const reply = await answer(ask, turn, waiting.text, {
        shop, shopId, conversationId, whatsappUser: user, upTo, address: `whatsapp:${user}`, now, later, cards: [], handedOver: false, freeTimes: [],
      });
      const text = waiting.greet && reply.text ? `${whatsappGreeting(shop.name)}\n\n${reply.text}` : reply.text;
      await done({ ...reply, text });
    } finally {
      // Does nothing after a normal finish.
      await abandonTurn(shopId, conversationId, turn.id);
    }
    // Before the next round, so they aren't left waiting for this answer.
    await deliverDue(shopId, clock());
  }
}

const off = (shop: PublicShop) => whatsappOff(shop.name, `${env.APP_URL}/s/${shop.slug}/book`);

/** Picks up messages whose answer never came, for example after a crash. */
export async function answerOverdue(ask: AskModel | null, shopId: string, clock: () => Date, later: Later): Promise<void> {
  const overdue = await asJob(shopId, (tx) => tx<{ id: string }[]>`
    select id from app.conversations
    where answer_due_at <= ${new Date(clock().getTime() - OVERDUE_MS)} order by answer_due_at limit 5`);
  await Promise.all(overdue.map(({ id }) => answerSafely(ask, shopId, id, clock, later)));
}

/** Never throws. A failed answer is tried again by the scheduled job. */
export async function answerSafely(...input: Parameters<typeof answerWaiting>): Promise<void> {
  try {
    await answerWaiting(...input);
  } catch (error) {
    console.error("A WhatsApp message was not answered", {
      conversation: input[2], error: error instanceof Error ? error.name : "unknown",
    });
  }
}
