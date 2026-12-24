import "server-only";
import type { TransactionSql } from "postgres";
import { hashToken } from "./secrets";

/** Booking later than this after the message doesn't count as winning them back. */
const CREDIT_DAYS = 30;

/**
 * The win-back message to credit a booking to, or null. It must have been sent
 * lately, to this same client, and not have won a booking already. So a link
 * passed to a friend, or used twice, adds nothing to the results.
 */
export async function invitedBy(
  tx: TransactionSql, token: string, clientId: string, now: Date,
): Promise<string | null> {
  const [message] = await tx<{ id: string }[]>`
    select w.id from app.winback_messages w
    where w.link_token_hash = ${hashToken(token)} and w.client_id = ${clientId} and w.status = 'sent'
      and w.sent_at > ${now}::timestamptz - make_interval(days => ${CREDIT_DAYS})
      and not exists (
        select 1 from app.bookings b
        where b.winback_message_id = w.id and b.credited_to = 'winback' and b.status <> 'cancelled')`;
  return message?.id ?? null;
}
