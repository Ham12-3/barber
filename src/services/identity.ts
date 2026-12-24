import "server-only";
import { randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { TransactionSql } from "postgres";
import { asVisitor } from "@/db/context";
import { messenger } from "@/messaging";
import type { Later } from "./later";
import { allowAttempt } from "./rate-limit";
import type { Result } from "./result";
import { keyedHash } from "./secrets";

/**
 * Proving who someone is in web chat. Nothing here may show whether an email
 * belongs to a client: not the answer, not an error, and not the time taken.
 */

const CODE_MINUTES = 10;
const VERIFIED_MINUTES = 30;
const MOST_ATTEMPTS = 5;

const hashCode = (conversationId: string, code: string) =>
  keyedHash("one-time-code", conversationId, code).toString("hex");

/** Always the same answer, with the lookup and the email left until afterwards. */
export async function requestCode(
  shopId: string, input: { conversationId: string; email: string; address: string }, now: Date, later: Later,
): Promise<Result<object, "too_many">> {
  const allowed = await allowAttempt(shopId, [
    { purpose: "code-email", who: input.email, most: 3 },
    { purpose: "code-chat", who: input.conversationId, most: 5 },
    { purpose: "code-address", who: input.address, most: 15 },
  ], 60, now);
  if (!allowed) return { ok: false, error: "too_many" };
  later(async () => {
    try {
      await sendCode(shopId, input.conversationId, input.email, now);
    } catch (error) {
      console.error("A code was not sent", {
        conversation: input.conversationId, error: error instanceof Error ? error.name : "unknown",
      });
    }
  });
  return { ok: true };
}

async function sendCode(shopId: string, conversationId: string, email: string, now: Date) {
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  const id = randomUUID();
  const found = await asVisitor(shopId, async (tx) => {
    const [client] = await tx<{ id: string; email: string; shop: string }[]>`
      select c.id, c.email, s.name as shop from app.clients c join app.shops s on s.id = c.shop_id
      where c.email = ${email} and c.anonymised_at is null`;
    if (!client) return null;
    await tx`
      insert into app.verification_codes
        (id, shop_id, conversation_id, client_id, code_hash, created_at, expires_at)
      values (${id}, ${shopId}, ${conversationId}, ${client.id}, ${hashCode(conversationId, code)}, ${now},
              ${new Date(now.getTime() + CODE_MINUTES * 60_000)})`;
    return client;
  });
  if (!found) return;
  // Sent directly, not through the outbox, because that would store the code.
  await messenger().send({
    shopId, channel: "email", sender: found.shop, to: found.email, key: `code:${id}`,
    subject: `Your code for ${found.shop}`,
    body: `Your code is ${code}\n\nType it into the chat with ${found.shop}. It lasts ${CODE_MINUTES} minutes and works once.\n\nIf you didn't ask for this, ignore this email. Never share the code with anyone.`,
  });
}

/**
 * Checks a code typed into the separate form. A wrong, old, used or never-sent
 * code all give the same answer.
 */
export async function checkCode(
  shopId: string, input: { conversationId: string; code: string; address: string }, now: Date,
): Promise<Result<object, "wrong" | "too_many">> {
  const allowed = await allowAttempt(shopId, [
    { purpose: "code-try-chat", who: input.conversationId, most: 20 },
    { purpose: "code-try-address", who: input.address, most: 40 },
  ], 60, now);
  if (!allowed) return { ok: false, error: "too_many" };

  return asVisitor(shopId, async (tx) => {
    // Counting the try and checking the limits is one statement, so tries sent
    // at the same moment cannot share an attempt or use a code twice.
    const [row] = await tx<{ id: string; client_id: string; code_hash: string }[]>`
      update app.verification_codes set attempts = attempts + 1
      where id = (
          select id from app.verification_codes where conversation_id = ${input.conversationId}
          order by created_at desc limit 1)
        and used_at is null and attempts < ${MOST_ATTEMPTS} and expires_at > ${now}
      returning id, client_id, code_hash`;
    const given = hashCode(input.conversationId, input.code);
    if (!row || !timingSafeEqual(Buffer.from(given), Buffer.from(row.code_hash))) {
      return { ok: false, error: "wrong" };
    }
    await tx`update app.verification_codes set used_at = ${now} where id = ${row.id}`;
    await tx`
      update app.conversations set client_id = ${row.client_id},
        verified_until = ${new Date(now.getTime() + VERIFIED_MINUTES * 60_000)}
      where id = ${input.conversationId}`;
    await tx`
      insert into app.audit_log (shop_id, actor_type, action, target_type, target_id)
      values (${shopId}, 'client', 'client.verified', 'conversation', ${input.conversationId})`;
    return { ok: true };
  });
}

/** The client this chat has proved to be, or null. The only source of identity. */
export async function verifiedClient(tx: TransactionSql, conversationId: string, now: Date): Promise<string | null> {
  const [row] = await tx<{ client_id: string }[]>`
    select client_id from app.conversations where id = ${conversationId} and verified_until > ${now}`;
  return row?.client_id ?? null;
}
