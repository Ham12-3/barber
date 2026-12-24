import "server-only";
import { capMicros, costMicros, type AiModel, type TokenCounts } from "@/core/ai-cost";
import { londonDate, londonInstant } from "@/core/time";
import { asVisitor } from "@/db/context";

/** Leaves room for at least one whole reply before a chat is offered. */
const ROOM_TO_START = 300_000;

const monthStart = (now: Date) => londonInstant(`${londonDate(now).slice(0, 7)}-01`, 0);

/** Whether the shop still has enough of this month's AI budget to start a chat. */
export async function hasAiBudget(shopId: string, now: Date): Promise<boolean> {
  const [row] = await asVisitor(shopId, (tx) => tx<{ cap: number; spent: number }[]>`
    select s.ai_cap_pence as cap, (
      select coalesce(sum(cost_micros), 0)::float8 from app.usage_records
      where kind = 'ai' and created_at >= ${monthStart(now)}) as spent
    from app.shops s`);
  return row !== undefined && row.spent + ROOM_TO_START <= capMicros(row.cap);
}

/**
 * Sets aside the most a call could cost before it is made. Returns null if that
 * would pass the cap. Calls are counted one at a time, so many at once cannot
 * slip past together.
 */
export async function reserveAiCost(
  shopId: string, input: { conversationId: string | null; model: AiModel; most: number }, now: Date,
): Promise<string | null> {
  return asVisitor(shopId, async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${`ai-cap:${shopId}`}, 0))`;
    const [shop] = await tx<{ cap: number }[]>`select ai_cap_pence as cap from app.shops`;
    if (!shop) return null;
    const [row] = await tx<{ id: string }[]>`
      insert into app.usage_records
        (shop_id, kind, model, cost_micros, currency, is_reservation, conversation_id, created_at)
      select ${shopId}, 'ai', ${input.model}, ${input.most}, 'USD', true, ${input.conversationId}, ${now}
      where ${input.most} + (
        select coalesce(sum(cost_micros), 0) from app.usage_records
        where kind = 'ai' and created_at >= ${monthStart(now)}) <= ${capMicros(shop.cap)}
      returning id`;
    return row?.id ?? null;
  });
}

/** Replaces the amount set aside with the real cost. Null means it was not billed. */
export async function settleAiCost(shopId: string, id: string, model: AiModel, tokens: TokenCounts | null) {
  await asVisitor(shopId, (tx) => tx`
    update app.usage_records set is_reservation = false,
      units = ${tx.json(tokens ?? {})}, cost_micros = ${tokens ? costMicros(model, tokens) : 0}
    where id = ${id} and is_reservation`);
}
