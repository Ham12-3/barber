import "server-only";
import { createHash, createHmac } from "node:crypto";
import { env } from "@/env";

/** For long random tokens. Only the hash is stored, so a leaked table opens nothing. */
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * For values someone could guess, such as an email or network address. Without
 * the server's secret, nobody can test guesses against what is stored.
 */
export function keyedHash(purpose: string, ...parts: string[]): Buffer {
  return createHmac("sha256", env.HASH_SECRET).update(JSON.stringify([purpose, ...parts])).digest();
}
