import "server-only";
import { headers } from "next/headers";

/** Set by the hosting platform, which replaces anything the visitor sends. */
export async function visitorAddress(): Promise<string> {
  return (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}
