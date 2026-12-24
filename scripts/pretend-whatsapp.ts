import { createHmac, randomUUID } from "node:crypto";
import { PRETEND_NUMBER_ID } from "../supabase/seed/shop";
import { options, run, setting } from "./tools";

/**
 * Sends the app on this computer a WhatsApp message, signed as Meta would sign
 * it. Read the answer at /dev/inbox. Nothing goes to WhatsApp.
 */

const { local, positionals, get } = options(["from?"], 'pnpm whatsapp:pretend "Hi, any space tomorrow?" [--from 447700900001]');

await run(async () => {
  const site = "http://localhost:3000";
  const text = positionals.join(" ").trim();
  // Only ever this computer, with the example secret.
  if (!local) throw new Error("Add --local. This only works on your own computer.");
  if (!text) throw new Error("Write a message in quotes.");
  const from = get("from") || "447700900001";
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "0", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp", metadata: { phone_number_id: PRETEND_NUMBER_ID },
      messages: [{
        id: `wamid.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text",
        from, from_user_id: `GB.${from}`, text: { body: text },
      }],
    } }] }],
  });
  const signature = createHmac("sha256", setting("WHATSAPP_APP_SECRET")).update(body).digest("hex");
  const response = await fetch(`${site}/api/webhooks/whatsapp`, {
    method: "POST", body, headers: { "Content-Type": "application/json", "X-Hub-Signature-256": `sha256=${signature}` },
  });
  if (!response.ok) throw new Error(`The app answered ${response.status}. Is "pnpm dev" running, with the WHATSAPP lines from .env.example in .env.local?`);
  console.log(`Sent. The answer appears at ${site}/dev/inbox in a few seconds.`);
});
