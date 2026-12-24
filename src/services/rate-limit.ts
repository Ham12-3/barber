import "server-only";
import { asVisitor } from "@/db/context";
import { keyedHash } from "./secrets";

export type Limit = { purpose: string; who: string; most: number };

/**
 * Counts one attempt against each limit and says whether all of them allow it.
 * It has its own transaction, so attempts still count when what follows fails.
 */
export async function allowAttempt(shopId: string, limits: Limit[], windowMinutes: number, now: Date) {
  const length = windowMinutes * 60_000;
  const windowStart = new Date(Math.floor(now.getTime() / length) * length);
  const rows = limits
    .map(({ purpose, who, most }) => ({ key: keyedHash(purpose, who).toString("hex"), most }))
    // Always in the same order, so two requests cannot block each other.
    .sort((a, b) => a.key.localeCompare(b.key));
  return asVisitor(shopId, async (tx) => {
    let allowed = true;
    for (const { key, most } of rows) {
      const [row] = await tx<{ count: number }[]>`
        insert into app.rate_limits as r (shop_id, key_hash, window_start)
        values (${shopId}, ${key}, ${windowStart})
        on conflict (shop_id, key_hash, window_start) do update set count = r.count + 1
        returning count`;
      if (!row || row.count > most) allowed = false;
    }
    return allowed;
  });
}
