import "server-only";
import { createClient } from "@supabase/supabase-js";
import { env } from "@/env";

/**
 * The only use of Supabase's secret key: adding and removing staff logins.
 * It cannot reach shop data, because that role has no access to the app schema.
 * Import this from src/services/logins.ts and nowhere else.
 */
export function authAdmin() {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  }).auth.admin;
}
