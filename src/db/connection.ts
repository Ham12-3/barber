import "server-only";
import postgres, { type Sql } from "postgres";
import { env } from "@/env";

// Next.js reloads modules during development. Reusing one pool stops each
// reload from opening more connections.
const store = globalThis as typeof globalThis & { chairfullPool?: Sql };

export function pool(): Sql {
  store.chairfullPool ??= postgres(env.DATABASE_URL, {
    max: 5,
    idle_timeout: 20,
    // The hosted connection pooler does not support prepared statements.
    prepare: false,
  });
  return store.chairfullPool;
}
