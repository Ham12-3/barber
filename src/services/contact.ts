import "server-only";
import type { TransactionSql } from "postgres";

/**
 * Who a booking or a place on the waitlist is for. On the web it is an email
 * someone typed, which proves nothing. On WhatsApp it is the person a verified
 * webhook named, and only the server ever fills it in.
 */
export type Contact =
  | { /** Trimmed and in lower case. */ email: string; whatsapp?: undefined }
  | { email?: undefined; whatsapp: { conversationId: string; user: string } };

/** The same for the same person, and never the same for an email and a number. */
export const contactKey = (contact: Contact) => contact.email ?? `whatsapp:${contact.whatsapp?.user}`;

/** One change at a time for each person. Every booking takes this before the barber. */
export const lockContact = (tx: TransactionSql, shopId: string, contact: Contact) =>
  tx`select pg_advisory_xact_lock(hashtextextended(${`${shopId}:${contactKey(contact)}`}, 0))`;

/**
 * The client's record, added if they are new. An existing one is left exactly
 * as it is. Call it holding their lock.
 */
export async function findOrAddClient(
  tx: TransactionSql, shopId: string, contact: Contact, name: string, now: Date,
): Promise<{ id: string; added: boolean }> {
  if (contact.whatsapp) {
    const [row] = await tx<{ id: string | null }[]>`
      select app.whatsapp_client(${contact.whatsapp.conversationId}, ${name}, ${now}) as id`;
    if (!row?.id) throw new Error("The WhatsApp chat has no client");
    // Changes made in the chat are answered there, so no second message is sent.
    await tx`select set_config('app.told_in_chat', 'yes', true)`;
    return { id: row.id, added: false };
  }
  const [added] = await tx<{ id: string }[]>`
    insert into app.clients (shop_id, name, email) values (${shopId}, ${name}, ${contact.email})
    on conflict (shop_id, email) do nothing returning id`;
  if (added) return { id: added.id, added: true };
  const [client] = await tx<{ id: string }[]>`select id from app.clients where email = ${contact.email}`;
  if (!client) throw new Error("The client was not saved");
  return { id: client.id, added: false };
}
