import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { env } from "@/env";
import type { AiMessage, Reply, Turn } from "@/services/conversations";
import { askWithinBudget, type AiRequest, type AskModel } from "./claude";
import { systemPrompt, userMessage } from "./prompt";
import { cancelBooking, createBooking, createWhatsAppBooking, findMyBookings, rescheduleBooking } from "./tools/bookings";
import { handoverToHuman, requestVerification } from "./tools/people";
import { checkAvailability, getShopInfo, listServices } from "./tools/shop";
import type { ToolContext } from "./tools/tool";
import { joinWaitlist, joinWaitlistOnWhatsApp } from "./tools/waitlist";

const TOOLS = {
  web: [
    getShopInfo, listServices, checkAvailability, createBooking, requestVerification,
    findMyBookings, rescheduleBooking, cancelBooking, joinWaitlist, handoverToHuman,
  ],
  // The number they write from is their proof, so there are no codes or emails.
  whatsapp: [
    getShopInfo, listServices, checkAvailability, createWhatsAppBooking,
    findMyBookings, rescheduleBooking, cancelBooking, joinWaitlistOnWhatsApp, handoverToHuman,
  ],
};
type Channel = keyof typeof TOOLS;
export const definitions = TOOLS.web.map((tool) => tool.definition);
export const whatsappDefinitions = TOOLS.whatsapp.map((tool) => tool.definition);
const channelOf = (context: ToolContext): Channel => (context.whatsappUser ? "whatsapp" : "web");

/** Includes the model's thinking, so it must be well above a short reply. */
const MAX_TOKENS = 4000;
const MOST_CALLS = 8;
/** All together, inside the page's 60 second limit. */
const TURN_MS = 50_000;
const LONGEST_REPLY = 2000;

const TROUBLE = "Sorry, I'm having trouble answering just now. You can use the booking form, or ask for a person.";
const DONE = "That's done. The details are below.";
const REFUSED = "Sorry, I can't help with that. I can answer questions about the shop, book you in, or pass you to a person.";

/** Answers one message: asks the model, runs the tools it wants, and repeats. */
export async function answer(ask: AskModel, turn: Turn, text: string, context: ToolContext): Promise<Reply> {
  const started = performance.now();
  const messages: AiMessage[] = [{ role: "user", content: userMessage(turn, text, context.now) }];
  let retried = false;

  // Whatever goes wrong, anything already booked must still be shown.
  const stop = (fallback: string): Reply => {
    const done = context.cards.some((card) => card.kind === "done");
    const reply = done ? DONE : fallback;
    return {
      text: reply, cards: done ? context.cards : [{ kind: "form" }],
      turn: [...messages, { role: "assistant", content: reply }],
    };
  };

  for (let call = 0; call < MOST_CALLS; call += 1) {
    // The SDK only takes whole milliseconds.
    const timeout = Math.floor(TURN_MS - (performance.now() - started));
    if (timeout < 3000) return stop(TROUBLE);
    const answered = await askWithinBudget(
      ask, context, buildRequest(channelOf(context), context.shop.name, [...turn.history, ...messages]), { timeout, now: context.now },
    );
    if (!answered.ok) return stop(TROUBLE);
    const { message } = answered;

    switch (message.stop_reason) {
      case "tool_use": {
        messages.push({ role: "assistant", content: message.content });
        messages.push({ role: "user", content: await runTools(message.content, context) });
        // The server has told the client, and the AI says nothing more.
        if (context.handedOver) return { text: "", cards: context.cards, turn: withoutThinking(messages) };
        break;
      }
      case "refusal":
        // Left out of what is sent next time, or it could be refused again.
        return { text: REFUSED, cards: context.cards, turn: [] };
      case "schema_enforcement_failed":
        // Rare. The answer must be thrown away, and asking again usually works.
        if (retried) return stop(TROUBLE);
        retried = true;
        break;
      case "end_turn": {
        const reply = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n").trim();
        if (!reply) return stop(TROUBLE);
        messages.push({ role: "assistant", content: message.content });
        return { text: reply.slice(0, LONGEST_REPLY), cards: context.cards, turn: withoutThinking(messages) };
      }
      default:
        console.error("The AI stopped early", { conversation: context.conversationId, reason: message.stop_reason });
        return stop(TROUBLE);
    }
  }
  return stop(TROUBLE);
}

function buildRequest(channel: Channel, shopName: string, messages: AiMessage[]): AiRequest {
  return {
    model: env.AI_MODEL,
    max_tokens: MAX_TOKENS,
    output_config: { effort: "low" },
    // One marker keeps the tools and rules cached for every chat in the shop.
    // The other moves along with this chat.
    system: [{ type: "text", text: systemPrompt(shopName, channel), cache_control: { type: "ephemeral" } }],
    cache_control: { type: "ephemeral" },
    tools: channel === "web" ? definitions : whatsappDefinitions,
    messages: messages as Anthropic.MessageParam[],
  };
}

async function runTools(content: Anthropic.ContentBlock[], context: ToolContext): Promise<Anthropic.ToolResultBlockParam[]> {
  const results: Anthropic.ToolResultBlockParam[] = [];
  // One at a time and in order, because some change what the next may do.
  for (const block of content) {
    if (block.type !== "tool_use") continue;
    const tool = TOOLS[channelOf(context)].find((item) => item.definition.name === block.name);
    const result = context.handedOver ? { error: "The chat has been passed to a person. Nothing was done." }
      : tool ? await tool.run(block.input, context) : { error: "There is no such tool." };
    results.push({
      type: "tool_result", tool_use_id: block.id, content: JSON.stringify(result), is_error: Boolean(result.error),
    });
  }
  return results;
}

/**
 * Thinking is only valid while everything before it stays the same. Leaving it
 * out of finished turns means a new prompt, tool or model never breaks a chat.
 */
const withoutThinking = (messages: AiMessage[]): AiMessage[] => messages.map(({ role, content }) => ({
  role,
  content: Array.isArray(content)
    ? content.filter((block: { type: string }) => block.type !== "thinking" && block.type !== "redacted_thinking")
    : content,
}));
