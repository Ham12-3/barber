import "server-only";
import type { TransactionSql } from "postgres";
import { z } from "zod";
import { pool } from "./connection";

/**
 * The only ways into the database.
 *
 * Each helper opens a transaction and, before anything else runs, switches to a
 * restricted role and records who is asking. Both settings end with the
 * transaction, so nothing leaks to the next request sharing the connection.
 */

const uuid = z.uuid();

type Work<T> = (tx: TransactionSql) => Promise<T>;

/** A signed-in owner or barber. The user id must come from a verified login. */
export async function asStaff<T>(userId: string, work: Work<T>): Promise<T> {
  const claims = JSON.stringify({ sub: uuid.parse(userId), role: "authenticated" });
  return run(work, "authenticated", "request.jwt.claims", claims);
}

/** A public visitor or AI tool. The shop must be chosen by the server. */
export async function asVisitor<T>(shopId: string, work: Work<T>): Promise<T> {
  return run(work, "shop_visitor", "app.shop_id", uuid.parse(shopId));
}

/**
 * A public visitor before the server knows which shop they want. Sees no rows
 * at all, and can only run the functions that turn a web address into a shop.
 */
export async function beforeShop<T>(work: Work<T>): Promise<T> {
  return run(work, "shop_visitor", "app.shop_id", "");
}

/** A scheduled job working on one shop. */
export async function asJob<T>(shopId: string, work: Work<T>): Promise<T> {
  return run(work, "job_runner", "app.shop_id", uuid.parse(shopId));
}

/** Every shop's id, for a job to work through one at a time. It can read nothing else. */
export async function listShopIds(): Promise<string[]> {
  const rows = await run((tx) => tx<{ id: string }[]>`select app.all_shop_ids() as id`, "job_runner", "app.shop_id", "");
  return rows.map((row) => row.id);
}

/** Which shop a WhatsApp number belongs to. Only for a webhook whose signature was checked. */
export async function shopForWhatsAppNumber(phoneNumberId: string): Promise<string | null> {
  const [row] = await run(
    (tx) => tx<{ id: string | null }[]>`select app.shop_id_for_whatsapp_number(${phoneNumberId}) as id`,
    "job_runner", "app.shop_id", "");
  return row?.id ?? null;
}

async function run<T>(
  work: Work<T>,
  role: "authenticated" | "shop_visitor" | "job_runner",
  setting: string,
  value: string,
): Promise<T> {
  const result = await pool().begin(async (tx) => {
    await tx`select set_config('role', ${role}, true), set_config(${setting}, ${value}, true)`;
    return { value: await work(tx) };
  });
  return result.value as T;
}
