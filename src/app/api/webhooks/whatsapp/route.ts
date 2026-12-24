import { createHmac, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { claude } from "@/ai/claude";
import { answerSafely } from "@/ai/whatsapp";
import { readWebhook } from "@/core/whatsapp-webhook";
import { env } from "@/env";
import { catchUp } from "@/services/jobs";
import type { Later } from "@/services/later";
import { keyedHash } from "@/services/secrets";
import { receiveWhatsApp } from "@/services/whatsapp-inbox";

/** Answers are written after Meta has had its reply, and the assistant may take 50 seconds. */
export const maxDuration = 120;

/** Meta sends 3 MB at most. */
const MOST_BYTES = 3_500_000;

const same = (a: string, b: string) => timingSafeEqual(keyedHash("compare", a), keyedHash("compare", b));

/** Meta checks once, when the webhook is set up, that the address is ours. */
export function GET(request: Request) {
  if (!env.whatsapp) return new Response(null, { status: 404 });
  const query = new URL(request.url).searchParams;
  const challenge = query.get("hub.challenge") ?? "";
  const ok = query.get("hub.mode") === "subscribe" && same(query.get("hub.verify_token") ?? "", env.whatsapp.verifyToken)
    && /^\w{1,200}$/.test(challenge);
  return ok ? new Response(challenge, { headers: { "Content-Type": "text/plain" } }) : new Response(null, { status: 403 });
}

/** Messages from clients, and news of messages we sent. */
export async function POST(request: Request) {
  if (!env.whatsapp) return new Response(null, { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > MOST_BYTES) return new Response(null, { status: 413 });
  const body = Buffer.from(await request.arrayBuffer());
  if (body.length > MOST_BYTES) return new Response(null, { status: 413 });
  // Checked against the exact bytes, before anything in them is read.
  const signature = createHmac("sha256", env.whatsapp.appSecret).update(body).digest("hex");
  if (!same(request.headers.get("x-hub-signature-256") ?? "", `sha256=${signature}`)) return new Response(null, { status: 401 });

  let json: unknown = null;
  try {
    json = JSON.parse(body.toString("utf8"));
  } catch {
    // Falls through to the answer below.
  }
  const events = readWebhook(json);
  if (!events) return new Response(null, { status: 400 });
  const { waiting, shops, failed } = await receiveWhatsApp(events, new Date());
  after(async () => {
    const work: Promise<void>[] = [];
    const later: Later = (task) => { work.push(task()); };
    await Promise.all(waiting.map(({ shopId, conversationId }) => answerSafely(claude(), shopId, conversationId, () => new Date(), later)));
    await Promise.allSettled(work);
    for (const shopId of shops) await catchUp(shopId, new Date());
  });
  // After a failure Meta sends it all again later. What was already saved is
  // recognised then, and not repeated.
  return new Response(null, { status: failed ? 500 : 200 });
}
