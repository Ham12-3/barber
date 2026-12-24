import "server-only";
import { env } from "@/env";
import { keyedHash } from "./secrets";

/**
 * Private links sent by email. Each is worked out from an id and the server's
 * secret when it is needed, so the database only ever holds its hash.
 */
type Purpose = "booking-email-link" | "offer-link" | "waitlist-link";

export const linkToken = (purpose: Purpose, id: string) => keyedHash(purpose, id).toString("base64url");

const pages: Record<Purpose, string> = { "booking-email-link": "b", "offer-link": "offer", "waitlist-link": "waiting" };
export const linkUrl = (purpose: Purpose, id: string) => `${env.APP_URL}/${pages[purpose]}/${linkToken(purpose, id)}`;

export const LINK_DAYS_AFTER = 7;
