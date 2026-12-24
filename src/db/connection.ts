import "server-only";
import postgres, { type Sql } from "postgres";
import { env, isLocal } from "@/env";

// Next.js reloads modules during development. Reusing one pool stops each
// reload from opening more connections.
const store = globalThis as typeof globalThis & { chairfullPool?: Sql };

export function pool(): Sql {
  store.chairfullPool ??= postgres(env.DATABASE_URL, {
    max: 5,
    idle_timeout: 20,
    // The hosted connection pooler does not support prepared statements.
    prepare: false,
    // Always encrypted once hosted. With Supabase's certificate the server also
    // has to prove who it is.
    ssl: isLocal ? false : env.DATABASE_CA_CERT ? { ca: env.DATABASE_CA_CERT, rejectUnauthorized: true } : "require",
  });
  return store.chairfullPool;
}
