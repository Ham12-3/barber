import "server-only";
import { londonDate } from "@/core/time";
import { asJob, listShopIds } from "@/db/context";
import { advanceOffers } from "./offers";
import { deliverDue } from "./outbox";

/**
 * Work that happens without anyone asking. It runs every minute, and again
 * straight after a change so nobody waits. Running it twice at once is safe.
 */

/** Never throws, because the change that came before it has already worked. */
export async function catchUp(shopId: string, now: Date): Promise<boolean> {
  const steps = [() => advanceOffers(shopId, now), () => deliverDue(shopId, now)];
  let ok = true;
  // Emails still go out when offers fail, and the other way round.
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      ok = false;
      console.error("A job failed", { shop: shopId, error: error instanceof Error ? error.name : "unknown" });
    }
  }
  return ok;
}

/** Every shop. One shop's problem never stops the others. */
export async function runJobs(now: Date): Promise<{ shops: number; failed: number }> {
  let failed = 0;
  const shops = await listShopIds();
  for (const shopId of shops) {
    const caughtUp = await catchUp(shopId, now);
    const tidied = await tidy(shopId, now).then(() => true, (error: unknown) => {
      console.error("Tidying failed", { shop: shopId, error: error instanceof Error ? error.name : "unknown" });
      return false;
    });
    if (!caughtUp || !tidied) failed += 1;
  }
  return { shops: shops.length, failed };
}

/** Deletes what is no longer needed. Conversations keep their row, for results. */
async function tidy(shopId: string, now: Date): Promise<void> {
  const yesterday = new Date(now.getTime() - 86_400_000);
  await asJob(shopId, async (tx) => {
    const [shop] = await tx<{ oldest: Date }[]>`
      select ${now}::timestamptz - make_interval(days => chat_retention_days) as oldest from app.shops`;
    if (!shop) return;
    await tx`delete from app.messages where created_at < ${shop.oldest}`;
    // Whoever hasn't written for that long is forgotten here too. A client's own
    // record keeps their number, and a STOP is kept for as long as it matters.
    await tx`
      update app.conversations c set whatsapp_user = null, whatsapp_to = null, session_token_hash = 'expired:' || id
      where channel = 'whatsapp' and whatsapp_user is not null and last_message_at < ${shop.oldest}
        and not exists (select 1 from app.client_channels ch where ch.provider_user_id = c.whatsapp_user)`;
    // Meta repeats a webhook for up to 7 days.
    await tx`delete from app.webhook_events where received_at < ${new Date(now.getTime() - 14 * 86_400_000)}`;
    // These hold a name and email, so they go with the chat.
    await tx`delete from app.booking_proposals where created_at < ${shop.oldest}`;
    await tx`delete from app.verification_codes where expires_at < ${yesterday}`;
    await tx`delete from app.rate_limits where window_start < ${yesterday}`;
    await tx`
      update app.waitlist_entries set status = 'expired' where status = 'waiting' and to_date < ${londonDate(now)}`;
  });
}
