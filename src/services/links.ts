import "server-only";
import { env } from "@/env";
import { keyedHash } from "./secrets";

/**
 * Private links sent by email. Each is worked out from an id and the server's
 * secret when it is needed, so the database only ever holds its hash.
 */
type Purpose = "booking-email-link" | "offer-link" | "waitlist-link" | "winback-link" | "unsubscribe-link";

export const linkToken = (purpose: Purpose, id: string) => keyedHash(purpose, id).toString("base64url");

const pages = {
  "booking-email-link": "b", "offer-link": "offer", "waitlist-link": "waiting", "unsubscribe-link": "unsubscribe",
};
export const linkUrl = (purpose: keyof typeof pages, id: string) => `${env.APP_URL}/${pages[purpose]}/${linkToken(purpose, id)}`;

/** The ordinary booking form, plus proof of which message brought them to it. */
export const winbackUrl = (shopSlug: string, id: string) =>
  `${env.APP_URL}/s/${shopSlug}/book?invite=${linkToken("winback-link", id)}`;

/** Where an email app sends its own unsubscribe button, without opening a page. */
export const oneClickUrl = (id: string) => `${env.APP_URL}/api/unsubscribe/${linkToken("unsubscribe-link", id)}`;

export const LINK_DAYS_AFTER = 7;
