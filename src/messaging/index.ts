import "server-only";
import { env, isLocal } from "@/env";
import { fakeMessenger, fakeWhatsApp } from "./fake";
import type { Messenger } from "./messenger";
import { resendMessenger } from "./resend";
import { metaSender, type WhatsAppSender } from "./whatsapp";

/** Nothing is ever really sent while using a database on this computer. */
export function messenger(): Messenger {
  if (isLocal) return fakeMessenger;
  // Checked when the app starts, in src/env.ts.
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) throw new Error("Email is not set up");
  return resendMessenger({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM });
}

/** Null until WhatsApp is set up. Everything else works without it. */
export function whatsapp(): WhatsAppSender | null {
  if (!env.whatsapp) return null;
  return isLocal ? fakeWhatsApp : metaSender(env.whatsapp.accessToken);
}
