import "server-only";
import { isLocal } from "@/env";
import { fakeMessenger } from "./fake";
import type { Messenger } from "./messenger";

/** The provider in use. A real email provider joins here in phase 7. */
export function messenger(): Messenger {
  if (isLocal) return fakeMessenger;
  throw new Error("No message provider is set up for a hosted database yet");
}
