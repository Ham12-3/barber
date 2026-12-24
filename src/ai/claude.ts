import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { mostMicros, type AiModel, type TokenCounts } from "@/core/ai-cost";
import { env } from "@/env";
import { reserveAiCost, settleAiCost } from "@/services/ai-usage";

/** Only models whose prices we know. */
export type AiRequest = Anthropic.MessageCreateParamsNonStreaming & { model: AiModel };
/** One call to the model. Tests pass a scripted one. */
export type AskModel = (request: AiRequest, options: { timeout: number }) => Promise<Anthropic.Message>;

let client: Anthropic | undefined;

/** The real model, or null when no key has been set. */
export function claude(): AskModel | null {
  if (!env.ANTHROPIC_API_KEY) return null;
  client ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 });
  const { messages } = client;
  return (request, options) => messages.create(request, options);
}

export type AiAnswer = { ok: true; message: Anthropic.Message } | { ok: false; error: "over_budget" | "unavailable" };

/** Makes one call inside the shop's spending cap, and records what it cost. */
export async function askWithinBudget(
  ask: AskModel, where: { shopId: string; conversationId: string | null }, request: AiRequest,
  { timeout, now }: { timeout: number; now: Date },
): Promise<AiAnswer> {
  const { model } = request;
  const most = mostMicros(model, Buffer.byteLength(JSON.stringify(request)), request.max_tokens);
  const reservation = await reserveAiCost(where.shopId, { conversationId: where.conversationId, model, most }, now);
  if (!reservation) return { ok: false, error: "over_budget" };
  try {
    const message = await ask(request, { timeout });
    await settleAiCost(where.shopId, reservation, model, countTokens(message.usage));
    return { ok: true, message };
  } catch (error) {
    if (!(error instanceof Anthropic.APIError)) throw error;
    console.error("The AI call failed", { status: error.status, request: error.requestID });
    // A refused call is free. One that was cut off may still be billed, so the
    // whole amount set aside is kept.
    if (error.status) await settleAiCost(where.shopId, reservation, model, null);
    return { ok: false, error: "unavailable" };
  }
}

const countTokens = (usage: Anthropic.Usage): TokenCounts => ({
  input: usage.input_tokens,
  cacheWrite: usage.cache_creation_input_tokens ?? 0,
  cacheRead: usage.cache_read_input_tokens ?? 0,
  output: usage.output_tokens,
});
