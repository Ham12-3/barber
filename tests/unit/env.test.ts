import { afterEach, describe, expect, it, vi } from "vitest";

const hosted = {
  DATABASE_URL: "postgresql://app_login.ref:secret@aws.example.com:6543/postgres", DATABASE_CA_CERT: "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----",
  SUPABASE_URL: "https://ref.example.com", SUPABASE_PUBLISHABLE_KEY: "sb_publishable", SUPABASE_SECRET_KEY: "sb_secret",
  HASH_SECRET: "h".repeat(40), CRON_SECRET: "c".repeat(40), APP_URL: "https://book.example.com",
  AI_MODEL: "claude-opus-5-6", AI_DRAFT_MODEL: "", ANTHROPIC_API_KEY: "", RESEND_API_KEY: "re_1234567890", EMAIL_FROM: "bookings@example.com",
  WHATSAPP_APP_SECRET: "", WHATSAPP_VERIFY_TOKEN: "", WHATSAPP_ACCESS_TOKEN: "",
};
const load = async (changes: Partial<Record<keyof typeof hosted, string>> = {}) => {
  vi.resetModules();
  for (const [name, value] of Object.entries({ ...hosted, ...changes })) vi.stubEnv(name, value);
  return import("@/env");
};
afterEach(() => vi.unstubAllEnvs());

describe("settings for a hosted app", () => {
  it("work with email alone", async () => {
    const { env, isLocal } = await load();
    expect(isLocal).toBe(false);
    expect(env.whatsapp).toBeNull();
  });

  it.each([
    ["HASH_SECRET", "local-only-hash-secret-0123456789abcdef"], ["CRON_SECRET", "local-only-cron-secret-0123456789abcdef"],
    ["APP_URL", "http://book.example.com"], ["RESEND_API_KEY", ""], ["EMAIL_FROM", ""], ["EMAIL_FROM", "not an address"],
    ["DATABASE_CA_CERT", "not a certificate"], ["DATABASE_CA_CERT", ""], ["AI_MODEL", "a-model-we-have-no-price-for"],
    ["AI_DRAFT_MODEL", "a-model-we-have-no-price-for"],
  ] as const)("refuse to start when %s is %j", async (name, value) => {
    await expect(load({ [name]: value })).rejects.toThrow(`Missing or invalid settings: ${name}.`);
  });

  it("can use another model for drafts, or the same one", async () => {
    expect((await load()).env.AI_DRAFT_MODEL).toBe("claude-opus-5-6");
    const { env } = await load({ AI_DRAFT_MODEL: "claude-sonnet-5-6" });
    expect(env).toMatchObject({ AI_MODEL: "claude-opus-5-6", AI_DRAFT_MODEL: "claude-sonnet-5-6" });
  });

  it("need all of WhatsApp or none of it, and never the example values", async () => {
    await expect(load({ WHATSAPP_APP_SECRET: "a".repeat(32) })).rejects.toThrow("WHATSAPP_VERIFY_TOKEN, WHATSAPP_ACCESS_TOKEN");
    const all = { WHATSAPP_APP_SECRET: "a".repeat(32), WHATSAPP_VERIFY_TOKEN: "b".repeat(32), WHATSAPP_ACCESS_TOKEN: "c".repeat(32) };
    expect((await load(all)).env.whatsapp).toMatchObject({ appSecret: all.WHATSAPP_APP_SECRET });
    await expect(load({ ...all, WHATSAPP_APP_SECRET: "local-only-whatsapp-app-secret" })).rejects.toThrow("WHATSAPP_APP_SECRET");
  });

  it("never show a value in the error", async () => {
    const error = await load({ HASH_SECRET: "too-short-but-private" }).then(() => null, (reason: unknown) => String(reason));
    expect(error).toContain("HASH_SECRET");
    expect(error).not.toContain("private");
  });
});
