import "server-only";
import { isIP } from "node:net";
import { createClient } from "@supabase/supabase-js";
import { env } from "@/env";

/**
 * The only two uses of Supabase's secret key are in this file. It cannot reach
 * shop data, because that role has no access to the app schema.
 */

/** Adds and removes staff logins. Only for src/services/logins.ts. */
export function authAdmin() {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  }).auth.admin;
}

/**
 * Signs someone in on behalf of a visitor. Supabase limits attempts for each
 * internet address, and would otherwise see only our server's, so a few bad
 * guesses could lock every shop out. It believes the address we pass on only
 * when it comes with the secret key.
 */
export function onBehalfOf(address: string) {
  return {
    key: env.SUPABASE_SECRET_KEY,
    headers: isIP(address) ? { "Sb-Forwarded-For": address } : undefined,
  };
}
