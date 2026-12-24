import "server-only";
import type { TransactionSql } from "postgres";
import { asksToStart, asksToStop, STARTED, STOPPED } from "@/core/whatsapp";
import type { DeliveryNews, IncomingMessage, Preference, WhatsAppEvent } from "@/core/whatsapp-webhook";
import { asJob, shopForWhatsAppNumber } from "@/db/context";
import { insertMessage, queueWhatsApp } from "./conversations";
import { hashToken, keyedHash } from "./secrets";

/**
 * Saves what a verified WhatsApp webhook says. Meta sends the same thing more
 * than once and out of order, so everything here is safe to repeat.
 */

export type Waiting = { shopId: string; conversationId: string };

/**
 * Returns the chats that now need an answer, each once. "failed" means some of
 * it wasn't saved. The rest was, and Meta should send all of it again.
 */
export async function receiveWhatsApp(
  events: WhatsAppEvent[], now: Date,
): Promise<{ waiting: Waiting[]; shops: string[]; failed: boolean }> {
  let failed = false;
  const shops = new Map<string, string | null>();
  const waiting = new Map<string, Waiting>();
  for (const event of events) {
    try {
      if (!shops.has(event.numberId)) shops.set(event.numberId, await shopForWhatsAppNumber(event.numberId));
      const shopId = shops.get(event.numberId);
      // A number we don't know. There is no shop to show it to.
      if (!shopId) continue;
      if (event.kind === "message") {
        const conversationId = await receiveMessage(shopId, event, now);
        if (conversationId) waiting.set(conversationId, { shopId, conversationId });
      } else if (event.kind === "status") {
        await receiveStatus(shopId, event);
      } else if (event.kind === "preference") {
        await receivePreference(shopId, event);
      } else {
        console.error("A WhatsApp message didn't say who sent it, so it was left out", { shop: shopId });
      }
    } catch (error) {
      failed = true;
      console.error("Part of a WhatsApp webhook was not saved", { kind: event.kind, error: error instanceof Error ? error.name : "unknown" });
    }
  }
  return { waiting: [...waiting.values()], shops: [...new Set([...shops.values()].filter((id) => id !== null))], failed };
}

const lockPerson = (tx: TransactionSql, shopId: string, user: string) =>
  // The same lock as booking, joining the waitlist and deleting a client.
  tx`select pg_advisory_xact_lock(hashtextextended(${`${shopId}:whatsapp:${user}`}, 0))`;

async function receiveMessage(shopId: string, event: IncomingMessage, now: Date): Promise<string | null> {
  return asJob(shopId, async (tx) => {
    await lockPerson(tx, shopId, event.user);
    // Saved with the message, so a repeat finds it and does nothing.
    const [first] = await tx`
      insert into app.webhook_events (provider, event_id, shop_id) values ('whatsapp', ${event.id}, ${shopId})
      on conflict do nothing returning id`;
    if (!first) return null;
    await followNumber(tx, event);

    // Nobody can choose this chat from a browser: the token is never given out.
    const token = keyedHash("whatsapp-chat", shopId, event.user).toString("base64url");
    const at = event.at < now ? event.at : now;
    const [chat] = await tx<{ id: string; shop: string; stopped: boolean; newer_stop: boolean }[]>`
      insert into app.conversations as c
        (shop_id, channel, session_token_hash, whatsapp_user, whatsapp_to, last_client_at, last_message_at)
      values (${shopId}, 'whatsapp', ${hashToken(token)}, ${event.user}, ${event.to}, ${at}, ${now})
      on conflict (session_token_hash) do update set
        whatsapp_to = excluded.whatsapp_to, last_message_at = excluded.last_message_at,
        last_client_at = greatest(c.last_client_at, excluded.last_client_at)
      returning id, (select name from app.shops) as shop, stopped_at is not null as stopped,
        coalesce(last_stop_at > ${event.at}, false) as newer_stop`;
    if (!chat) throw new Error("The conversation was not saved");
    await insertMessage(tx, shopId, chat.id, "client", event.text);

    const stop = asksToStop(event.text);
    if (stop) {
      await tx`
        update app.conversations set stopped_at = coalesce(stopped_at, ${now}), last_stop_at = greatest(last_stop_at, ${event.at})
        where id = ${chat.id}`;
      if (chat.stopped) return null;
      await optOut(tx, event.user, "They sent STOP on WhatsApp");
    }
    if (stop || (chat.stopped && asksToStart(event.text))) {
      if (!stop) {
        // Sent before their latest STOP, and only now arriving.
        if (chat.newer_stop) return null;
        await tx`update app.conversations set stopped_at = null where id = ${chat.id}`;
      }
      // Each answer costs the shop, so it isn't repeated all day.
      const [today] = await tx<{ count: number }[]>`
        select count(*)::integer as count from app.messages
        where conversation_id = ${chat.id} and author = 'system' and content in (${STOPPED(chat.shop)}, ${STARTED(chat.shop)})
          and created_at > now() - interval '1 day'`;
      if ((today?.count ?? 0) >= 2) return null;
      const reply = await insertMessage(tx, shopId, chat.id, "system", (stop ? STOPPED : STARTED)(chat.shop));
      await queueWhatsApp(tx, shopId, reply, now);
      return null;
    }
    await tx`update app.conversations set answer_due_at = ${now}, answer_tries = 0 where id = ${chat.id}`;
    return chat.id;
  });
}

/**
 * Keeps the number we write to up to date. If a number now belongs to someone
 * else, the person who had it is no longer reached there, and the new one gets
 * nothing of theirs.
 */
async function followNumber(tx: TransactionSql, { user, to }: IncomingMessage) {
  await tx`
    delete from app.client_channels
    where channel = 'whatsapp' and address = ${to} and provider_user_id is distinct from ${user}`;
  await tx`
    update app.conversations set whatsapp_to = null, last_client_at = null
    where channel = 'whatsapp' and whatsapp_to = ${to} and whatsapp_user <> ${user}`;
  await tx`
    update app.client_channels set address = ${to}
    where channel = 'whatsapp' and provider_user_id = ${user} and address <> ${to}`;
}

/** Off the waitlist, and no marketing. */
async function optOut(tx: TransactionSql, user: string, wording: string) {
  const [person] = await tx<{ client_id: string }[]>`
    select client_id from app.client_channels where channel = 'whatsapp' and provider_user_id = ${user}`;
  if (!person) return;
  const left = await tx<{ id: string }[]>`
    update app.waitlist_entries set status = 'left' where client_id = ${person.client_id} and status = 'waiting' returning id`;
  if (left.length > 0) {
    await tx`
      update app.slot_offers set status = 'declined'
      where status = 'open' and waitlist_entry_id in ${tx(left.map((row) => row.id))}`;
  }
  await tx`
    insert into app.consent_records (shop_id, client_id, purpose, granted, wording, source)
    select shop_id, id, 'marketing_whatsapp', false, ${wording}, 'whatsapp' from app.clients where id = ${person.client_id}`;
}

/** What became of a message we sent, and whether Meta charged for it. */
async function receiveStatus(shopId: string, news: DeliveryNews) {
  await asJob(shopId, async (tx) => {
    if (news.status === "failed") {
      // Final. A late "sent" must not hide it.
      await tx`
        update app.outbound_messages set status = 'failed', failure = ${news.failure ?? "failed"}
        where id = ${news.key} and channel = 'whatsapp' and status in ('sending', 'sent', 'failed')`;
    }
    if (news.status === "failed") {
      await tx`delete from app.usage_records where outbound_message_id = ${news.key}`;
    } else if (news.charged === false) {
      await tx`
        update app.usage_records set cost_micros = 0, is_reservation = false where outbound_message_id = ${news.key}`;
    } else if (news.charged) {
      await tx`update app.usage_records set is_reservation = false where outbound_message_id = ${news.key}`;
    }
  });
}

/** They used WhatsApp's own setting. We never send marketing there, so only stopping matters. */
async function receivePreference(shopId: string, event: Preference) {
  if (event.marketing) return;
  await asJob(shopId, async (tx) => {
    await lockPerson(tx, shopId, event.user);
    const [first] = await tx`
      insert into app.webhook_events (provider, event_id, shop_id)
      values ('whatsapp', ${`preference:${hashToken(event.user)}:${event.at.getTime()}`}, ${shopId})
      on conflict do nothing returning id`;
    if (first) await optOut(tx, event.user, "They stopped marketing messages in WhatsApp");
  });
}
