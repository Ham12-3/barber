import "server-only";
import { z } from "zod";
import { AI_MODELS } from "@/core/ai-cost";

const schema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  SUPABASE_URL: z.url({ protocol: /^https?$/ }),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  SUPABASE_SECRET_KEY: z.string().min(1),
  HASH_SECRET: z.string().min(32),
  /** Vercel sends this with every scheduled call. */
  CRON_SECRET: z.string().min(32),
  /** Where this site lives, for links in emails. Never taken from a request. */
  APP_URL: z.url({ protocol: /^https?$/ }),
  /** Only models whose prices we know, so the spending cap always works. */
  AI_MODEL: z.enum(AI_MODELS),
  /** Without a key the site still runs, and clients get the booking form. */
  ANTHROPIC_API_KEY: z.string().optional().transform((key) => key || undefined),
});

const result = schema.safeParse(process.env);
if (!result.success) {
  // Name the settings but never print their values.
  const names = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
  throw new Error(`Missing or invalid settings: ${names.join(", ")}. See .env.example.`);
}

export const env = result.data;

/** True only when the app is using a database on this computer. */
export const isLocal = ["127.0.0.1", "localhost"].includes(new URL(env.DATABASE_URL).hostname);
