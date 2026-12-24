export const AI_MODELS = ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"] as const;
export type AiModel = (typeof AI_MODELS)[number];

/**
 * US dollars per million tokens, which is the same number as millionths of a
 * dollar per token. Checked on 24 December 2026 at
 * https://platform.claude.com/docs/en/about-claude/pricing
 * Haiku costs more above 100,000 tokens, which a chat here cannot reach.
 */
const PRICES: Record<AiModel, { input: number; cacheWrite: number; cacheRead: number; output: number }> = {
  "claude-opus-5-6": { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 },
  "claude-sonnet-5-6": { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
  "claude-haiku-5-5": { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 },
};

export type TokenCounts = { input: number; cacheWrite: number; cacheRead: number; output: number };

/** What one call cost, in millionths of a dollar, rounded up. */
export function costMicros(model: AiModel, tokens: TokenCounts): number {
  const price = PRICES[model];
  return Math.ceil(
    tokens.input * price.input + tokens.cacheWrite * price.cacheWrite
    + tokens.cacheRead * price.cacheRead + tokens.output * price.output,
  );
}

/** The most a call could cost. A token is never smaller than one byte. */
export const mostMicros = (model: AiModel, requestBytes: number, maxTokens: number) =>
  costMicros(model, { input: 0, cacheWrite: requestBytes, cacheRead: 0, output: maxTokens });

/**
 * The shop's cap is in pence and Claude is billed in dollars. Counting $1 as £1
 * needs no exchange rate, and errs on the side of stopping early.
 */
export const capMicros = (pence: number) => pence * 10_000;
