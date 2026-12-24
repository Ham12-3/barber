import "server-only";
import type { TransactionSql } from "postgres";

type Entry = {
  shopId: string;
  userId: string;
  action: string;
  target?: { type: string; id: string };
};

/** Records who changed what. Never pass names, emails or message text. */
export async function auditStaff(tx: TransactionSql, { shopId, userId, action, target }: Entry) {
  await tx`
    insert into app.audit_log (shop_id, actor_type, actor_id, action, target_type, target_id)
    values (${shopId}, 'staff', ${userId}, ${action}, ${target?.type ?? null}, ${target?.id ?? null})`;
}
