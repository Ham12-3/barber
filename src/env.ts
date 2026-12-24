import "server-only";
import { z } from "zod";
import { AI_MODELS } from "@/core/ai-cost";

/** An empty line in the settings file means "not set up". */
const optional = <T extends z.ZodType<string>>(rule: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), rule.optional());

const localHosts = ["127.0.0.1", "localhost"];
const onThisComputer = (address: string) => localHosts.includes(URL.parse(address)?.hostname ?? "");

const schema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /** The hosted database's certificate, so we know we are talking to it. */
  DATABASE_CA_CERT: optional(z.string().startsWith("-----BEGIN CERTIFICATE-----")),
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
  /** Writes win-back drafts. Empty means the same model as the chat. */
  AI_DRAFT_MODEL: optional(z.enum(AI_MODELS)),
  /** Without a key the site still runs, and clients get the booking form. */
  ANTHROPIC_API_KEY: optional(z.string()),
  /** Real email. Needed as soon as the database is hosted. */
  RESEND_API_KEY: optional(z.string().min(10)),
  /** An address on a domain that Resend has checked is ours. */
  EMAIL_FROM: optional(z.email()),
  /** WhatsApp, from your own Meta app. All three or none. */
  WHATSAPP_APP_SECRET: optional(z.string().min(16)),
  WHATSAPP_VERIFY_TOKEN: optional(z.string().min(16)),
  WHATSAPP_ACCESS_TOKEN: optional(z.string().min(16)),
}).superRefine((settings, context) => {
  const parts = ["WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_ACCESS_TOKEN"] as const;
  const missing = parts.filter((name) => !settings[name]);
  if (missing.length < parts.length) {
    for (const name of missing) context.addIssue({ code: "custom", path: [name], message: "WhatsApp needs all three" });
  }
  if (onThisComputer(settings.DATABASE_URL)) return;
  // The example values are public, so a hosted app must never run on them.
  const wrong = {
    HASH_SECRET: settings.HASH_SECRET.startsWith("local-only"),
    CRON_SECRET: settings.CRON_SECRET.startsWith("local-only"),
    APP_URL: !settings.APP_URL.startsWith("https://"),
    SUPABASE_URL: !settings.SUPABASE_URL.startsWith("https://"),
    DATABASE_CA_CERT: !settings.DATABASE_CA_CERT,
    RESEND_API_KEY: !settings.RESEND_API_KEY,
    EMAIL_FROM: !settings.EMAIL_FROM,
    ...Object.fromEntries(parts.map((name) => [name, settings[name]?.startsWith("local-only") ?? false])),
  };
  for (const [name, bad] of Object.entries(wrong)) {
    if (bad) context.addIssue({ code: "custom", path: [name], message: "Not ready for a hosted database" });
  }
}).transform(({ WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN, WHATSAPP_ACCESS_TOKEN, ...settings }) => ({
  ...settings,
  AI_DRAFT_MODEL: settings.AI_DRAFT_MODEL ?? settings.AI_MODEL,
  whatsapp: WHATSAPP_APP_SECRET && WHATSAPP_VERIFY_TOKEN && WHATSAPP_ACCESS_TOKEN
    ? { appSecret: WHATSAPP_APP_SECRET, verifyToken: WHATSAPP_VERIFY_TOKEN, accessToken: WHATSAPP_ACCESS_TOKEN } : null,
}));

const result = schema.safeParse(process.env);
if (!result.success) {
  // Name the settings but never print their values.
  const names = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
  throw new Error(`Missing or invalid settings: ${names.join(", ")}. See .env.example.`);
}

export const env = result.data;

/** True only when the app is using a database on this computer. */
export const isLocal = onThisComputer(env.DATABASE_URL);
