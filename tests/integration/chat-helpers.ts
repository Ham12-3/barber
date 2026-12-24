import { randomUUID } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import type { AiRequest, AskModel } from "@/ai/claude";
import type { Visitor } from "@/ai/chat";
import type { OutgoingEmail } from "@/messaging/messenger";
import type { OutgoingWhatsApp } from "@/messaging/whatsapp";
import { admin, createShop, type TestShop } from "./fixtures";

/** Messages the fake provider was given. Files that use it must mock "@/messaging". */
export const outbox = { sent: [] as OutgoingEmail[], whatsapp: [] as OutgoingWhatsApp[], broken: false as boolean | Error };
export const fakeMessaging = {
  messenger: () => ({
    async send(message: OutgoingEmail) {
      if (outbox.broken) throw outbox.broken === true ? new Error("The provider is down") : outbox.broken;
      outbox.sent.push(message);
      return randomUUID();
    },
  }),
  whatsapp: () => ({
    async send(message: OutgoingWhatsApp) {
      if (outbox.broken) throw outbox.broken === true ? new Error("The provider is down") : outbox.broken;
      outbox.whatsapp.push(message);
      return `wamid.${randomUUID()}`;
    },
  }),
};

/** A Monday. The shop is open on Tuesdays and Sundays. */
export const now = new Date("2031-03-03T12:00:00Z");
export const later = (minutes: number, from = now) => new Date(from.getTime() + minutes * 60_000);

/** A shop with two barbers, open 09:00 to 17:00. The second charges £25 for 45 minutes. */
export async function createOpenShop(): Promise<TestShop> {
  const shop = await createShop();
  await admin`insert into app.barber_services ${admin([
    { shop_id: shop.id, barber_id: shop.barbers[0], service_id: shop.service, price_pence: null, duration_minutes: null },
    { shop_id: shop.id, barber_id: shop.barbers[1], service_id: shop.service, price_pence: 2500, duration_minutes: 45 },
  ])}`;
  await admin`insert into app.working_hours ${admin(shop.barbers.flatMap((barber_id) => [2, 7].map((weekday) => ({
    shop_id: shop.id, barber_id, weekday, kind: "work", start_time: "09:00", end_time: "17:00",
  }))))}`;
  return shop;
}

type Block = { type: "text"; text: string } | { type: "tool_use"; name: string; input: unknown } | { type: "thinking" };
type Script = Block[] | Error | { stop: Anthropic.StopReason };
/** What each tool answered since the model last spoke. */
type Results = Record<string, unknown>[];

export const say = (text: string): Block[] => [{ type: "text", text }];
export const call = (name: string, input: unknown = {}): Block => ({ type: "tool_use", name, input });

/**
 * Stands in for the AI. Each step is what it answers next, and may depend on
 * what the tools returned. "requests" is everything it was sent.
 */
export function scripted(...steps: (Script | ((results: Results) => Script | Promise<Script>))[]) {
  const requests: AiRequest[] = [];
  const ask: AskModel = async (request, { timeout }) => {
    // The real SDK refuses anything else.
    if (!Number.isInteger(timeout) || timeout <= 0) throw new Error("timeout must be an integer");
    requests.push(structuredClone(request));
    const step = steps[requests.length - 1];
    if (!step) throw new Error("The script has run out");
    const answer = typeof step === "function" ? await step(toolResults(request)) : step;
    if (answer instanceof Error) throw answer;
    const content = Array.isArray(answer) ? answer : say("partial");
    const usesTools = content.some((block) => block.type === "tool_use");
    return {
      id: randomUUID(), type: "message", role: "assistant", model: request.model,
      content: content.map((block, index) => (block.type === "thinking"
        ? { type: "thinking", thinking: "", signature: "signed" } : block.type === "tool_use"
          ? { ...block, id: `use_${requests.length}_${index}` } : { ...block, citations: null })),
      stop_reason: Array.isArray(answer) ? (usesTools ? "tool_use" : "end_turn") : answer.stop,
      stop_sequence: null,
      usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 1000 },
    } as unknown as Anthropic.Message;
  };
  return { ask, requests };
}

function toolResults(request: AiRequest): Results {
  const last = request.messages.at(-1)?.content;
  if (!Array.isArray(last)) return [];
  return last.flatMap((block) => (block.type === "tool_result" ? [JSON.parse(String(block.content))] : []));
}

/** One person's browser: keeps the cookie, and waits for work left until later. */
export function browser(shop: TestShop, address: string = randomUUID()) {
  const work: Promise<void>[] = [];
  const visitor: Visitor = {
    shop: { id: shop.id, slug: `test-${shop.id}`, name: "Test Shop", address: "" },
    token: undefined, address, now, later: (task) => { work.push(task()); },
  };
  return {
    visitor,
    at: (when: Date) => ({ ...visitor, now: when }),
    settled: () => Promise.all(work),
  };
}

/** Marks the chat as proved to be this client, as a correct code would. */
export async function verify(shop: TestShop, client = shop.client, until = later(30)) {
  await admin`update app.conversations set client_id = ${client}, verified_until = ${until} where shop_id = ${shop.id}`;
}
