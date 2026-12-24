import "server-only";
import { asJob } from "@/db/context";
import { messenger } from "@/messaging";

const MOST_ATTEMPTS = 5;

/**
 * Sends saved messages. Claiming each one first means two workers cannot both
 * send it. Failures go back in the queue for the scheduled job in phase 5.
 */
export async function deliver(shopId: string, messageIds: string[]): Promise<void> {
  for (const id of messageIds) {
    const [message] = await asJob(shopId, (tx) => tx<
      { to_address: string; subject: string; body: string; attempts: number }[]
    >`
      update app.outbound_messages set status = 'sending', attempts = attempts + 1
      where id = ${id} and status = 'queued' and channel = 'email'
      returning to_address, subject, body, attempts`);
    if (!message) continue;
    try {
      const providerId = await messenger().send({
        shopId, channel: "email", to: message.to_address, subject: message.subject, body: message.body,
      });
      await asJob(shopId, (tx) => tx`
        update app.outbound_messages set status = 'sent', sent_at = now(), provider_message_id = ${providerId}
        where id = ${id}`);
    } catch (error) {
      console.error("A message was not sent", { id, error: error instanceof Error ? error.name : "unknown" });
      const next = message.attempts >= MOST_ATTEMPTS ? "failed" : "queued";
      await asJob(shopId, (tx) => tx`
        update app.outbound_messages set status = ${next}, send_after = now() + interval '5 minutes' where id = ${id}`);
    }
  }
}
