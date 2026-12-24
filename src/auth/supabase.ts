import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { env } from "@/env";
import { cookieOptions } from "./cookie-options";

/** Supabase is used for login only. All data goes through src/db. */
export async function authClient() {
  const store = await cookies();
  return createServerClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions,
    cookies: {
      getAll: () => store.getAll(),
      setAll(toSet) {
        try {
          for (const { name, value, options } of toSet) store.set(name, value, options);
        } catch {
          // Pages cannot set cookies. src/proxy.ts refreshes the login instead.
        }
      },
    },
  });
}
