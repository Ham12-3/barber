import "server-only";
import { randomUUID } from "node:crypto";
import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isLocal } from "@/env";
import type { Messenger, OutgoingEmail } from "./messenger";
import type { OutgoingWhatsApp, WhatsAppSender } from "./whatsapp";

const file = join(/* turbopackIgnore: true */ process.cwd(), ".dev-inbox.jsonl");

export type SavedMessage = (OutgoingEmail | OutgoingWhatsApp) & { id: string; sentAt: string };

/**
 * Saves messages to a file on this computer instead of sending them. The file
 * holds one-time codes, so everything here refuses to work with a hosted database.
 */
export const fakeMessenger: Messenger = { send: save };
export const fakeWhatsApp: WhatsAppSender = { send: save };

async function save(message: OutgoingEmail | OutgoingWhatsApp): Promise<string> {
  refuseUnlessLocal();
  const saved: SavedMessage = { ...message, id: randomUUID(), sentAt: new Date().toISOString() };
  await appendFile(file, `${JSON.stringify(saved)}\n`);
  return saved.id;
}

/** Newest first. */
export async function readFakeInbox(): Promise<SavedMessage[]> {
  refuseUnlessLocal();
  const text = await readFile(file, "utf8").catch(() => "");
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as SavedMessage).reverse();
}

function refuseUnlessLocal() {
  if (!isLocal) throw new Error("The fake message provider only works on a local database");
}
