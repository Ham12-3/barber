import "server-only";
import { ASSISTANT_SHARE, messageMicros, type Category } from "@/core/whatsapp";
import { londonMonth, monthStart } from "@/core/time";
import { asJob } from "@/db/context";

/**
 * Sets aside the list price before a message goes, so the shop's monthly limit
 * can't be passed. Returns false if this message would pass it. The assistant
 * stops a little sooner than people and reminders do.
 */
export async function reserveMessageCost(
  shopId: string, message: { id: string; to: string; category: Category; fromAssistant: boolean }, now: Date,
): Promise<boolean> {
  const micros = messageMicros(message.to, message.category);
  return asJob(shopId, async (tx) => {
    // Counted one at a time, so many at once cannot slip past together.
    await tx`select pg_advisory_xact_lock(hashtextextended(${`whatsapp-cap:${shopId}`}, 0))`;
    const [row] = await tx`
      insert into app.usage_records
        (shop_id, kind, units, cost_micros, currency, is_reservation, outbound_message_id, created_at)
      select id, 'whatsapp', ${tx.json({ messages: 1 })}, ${micros}, 'GBP', true, ${message.id}, ${now}
      from app.shops
      where ${micros} + (
        select coalesce(sum(cost_micros), 0) from app.usage_records
        where kind = 'whatsapp' and created_at >= ${monthStart(londonMonth(now))}
          and outbound_message_id is distinct from ${message.id}
      ) <= whatsapp_cap_pence * 10000 * ${message.fromAssistant ? ASSISTANT_SHARE : 1}::float8
      on conflict (outbound_message_id) do update set cost_micros = excluded.cost_micros, is_reservation = true
      returning id`;
    return row !== undefined;
  });
}

/** The message never went, so it costs and counts for nothing. */
export const releaseMessageCost = (shopId: string, id: string) => asJob(shopId, (tx) => tx`
  delete from app.usage_records where outbound_message_id = ${id} and is_reservation`);

/** Whether the assistant's share of this month's limit has room for a reply. */
export async function canAssistantSend(shopId: string, now: Date): Promise<boolean> {
  const [row] = await asJob(shopId, (tx) => tx<{ cap: number; spent: number }[]>`
    select whatsapp_cap_pence as cap, (
      select coalesce(sum(cost_micros), 0)::float8 from app.usage_records
      where kind = 'whatsapp' and created_at >= ${monthStart(londonMonth(now))}) as spent
    from app.shops`);
  // Counted at the dearest price, because the reply is not written yet.
  return row !== undefined && row.spent + messageMicros("", "service") <= row.cap * 10_000 * ASSISTANT_SHARE;
}
