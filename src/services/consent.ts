import "server-only";
import type { TransactionSql } from "postgres";
import { STAFF_OPT_OUT, UNSUBSCRIBED } from "@/core/consent";
import { asStaff, asVisitor, beforeShop } from "@/db/context";
import { auditStaff } from "./audit";
import type { Result } from "./result";
import { hashToken, keyedHash } from "./secrets";
import type { StaffScope } from "./shop";

/**
 * Opting out of marketing. The newest record is what counts, and it is read as
 * each message goes out, so an opt-out works from the next moment.
 */

export const suppressionHash = (shopId: string, email: string) =>
  keyedHash("marketing-opt-out", shopId, email).toString("hex");

/** Whether this email opted out before its record was deleted. */
export async function hasOptedOut(tx: TransactionSql, shopId: string, email: string): Promise<boolean> {
  const [row] = await tx`
    select 1 from app.marketing_suppressions where email_hash = ${suppressionHash(shopId, email)}`;
  return row !== undefined;
}

async function shopOf(token: string): Promise<{ shopId: string; hash: string } | null> {
  const hash = hashToken(token);
  const [found] = await beforeShop((tx) => tx<{ id: string | null }[]>`select app.shop_id_for_unsubscribe(${hash}) as id`);
  return found?.id ? { shopId: found.id, hash } : null;
}

/** What the link in a marketing email shows. Looking changes nothing. */
export async function findUnsubscribe(token: string): Promise<{ shop_name: string; on: boolean } | null> {
  const shop = await shopOf(token);
  if (!shop) return null;
  const [row] = await asVisitor(shop.shopId, (tx) => tx<{ shop_name: string; on: boolean }[]>`
    select shop.name as shop_name, coalesce((
      select granted from app.consent_records r
      where r.client_id = w.client_id and r.purpose = 'marketing_email'
      order by position desc limit 1), false) as on
    from app.winback_messages w join app.shops shop on shop.id = w.shop_id
    where w.unsubscribe_hash = ${shop.hash}`);
  return row ?? null;
}

/** Only ever turns marketing off. */
export async function unsubscribe(token: string): Promise<Result<object, "not_found">> {
  const shop = await shopOf(token);
  if (!shop) return { ok: false, error: "not_found" };
  await asVisitor(shop.shopId, (tx) => tx`
    insert into app.consent_records (shop_id, client_id, purpose, granted, wording, source)
    select shop_id, client_id, 'marketing_email', false, ${UNSUBSCRIBED}, 'unsubscribe_link'
    from app.winback_messages where unsubscribe_hash = ${shop.hash}`);
  return { ok: true };
}

/** For a client who asks in person. Staff can turn marketing off but never on. */
export async function optOutForClient(staff: StaffScope, clientId: string): Promise<Result<object, "not_found">> {
  return asStaff(staff.user_id, async (tx) => {
    const [saved] = await tx`
      insert into app.consent_records (shop_id, client_id, purpose, granted, wording, source)
      select shop_id, id, 'marketing_email', false, ${STAFF_OPT_OUT}, 'staff'
      from app.clients where id = ${clientId} and shop_id = ${staff.shop_id} and anonymised_at is null
      returning id`;
    if (!saved) return { ok: false, error: "not_found" };
    await auditStaff(tx, {
      shopId: staff.shop_id, userId: staff.user_id, action: "client.opted_out", target: { type: "client", id: clientId },
    });
    return { ok: true };
  });
}
