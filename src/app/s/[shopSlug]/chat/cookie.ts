import { cookieOptions } from "@/auth/cookie-options";

export const CHAT_COOKIE = "chat";

/** Lets someone come back to their chat for a week. Each shop has its own. */
export const chatCookie = (slug: string) =>
  ({ ...cookieOptions, path: `/s/${slug}`, maxAge: 7 * 24 * 60 * 60 });
