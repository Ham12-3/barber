import "server-only";
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  SUPABASE_URL: z.url({ protocol: /^https?$/ }),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  SUPABASE_SECRET_KEY: z.string().min(1),
  HASH_SECRET: z.string().min(32),
});

const result = schema.safeParse(process.env);
if (!result.success) {
  // Name the settings but never print their values.
  const names = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
  throw new Error(`Missing or invalid settings: ${names.join(", ")}. See .env.example.`);
}

export const env = result.data;
