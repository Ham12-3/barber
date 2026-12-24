import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { addDays, londonDate } from "../../src/core/time";

// Stands in for the Claude API in browser tests, so they are free and always
// give the same answers. It knows only the few sentences the tests type.

type Block = { type: string; name?: string; input?: Record<string, unknown>; content?: unknown };
type Message = { role: string; content: string | Block[] };
type Call = { name: string; input: Record<string, unknown> };

const nothing = { service_id: null, barber_id: null, date: null, time: null, client_name: null, client_email: null };

function answer(messages: Message[]): string | Call {
  const last = messages.at(-1)?.content;
  const everything = JSON.stringify(messages).replaceAll("\\", "");
  const newest = (key: string) => [...everything.matchAll(new RegExp(`"${key}":"([0-9a-f-]{36})"`, "g"))].at(-1)?.[1] ?? null;

  if (typeof last === "string") {
    const text = String((JSON.parse(last) as { client_message: string }).client_message);
    if (/person/i.test(text)) return { name: "handover_to_human", input: { reason: "asked_for_person" } };
    if (/^Yes, book/.test(text)) return { name: "create_booking", input: { ...nothing, proposal_id: newest("proposal_id") } };
    if (/^Yes, cancel/.test(text)) return { name: "cancel_booking", input: { proposal_id: newest("proposal_id"), booking_id: null } };
    if (/cancel/i.test(text)) return { name: "request_verification", input: { email: "alex@example.com" } };
    if (/entered my code/.test(text)) return { name: "find_my_bookings", input: {} };
    if (/haircut/i.test(text)) return { name: "list_services", input: {} };
    return "How can I help?";
  }
  const result = JSON.stringify(last).replaceAll("\\", "");
  const called = messages.at(-2)?.content;
  const tool = Array.isArray(called) ? called.find((block) => block.type === "tool_use")?.name : undefined;
  if (tool === "list_services") {
    return { name: "create_booking", input: {
      ...nothing, proposal_id: null, service_id: newest("service_id"), date: addDays(londonDate(new Date()), 1),
      time: "10:00", client_name: "Alex Test", client_email: "alex@example.com",
    } };
  }
  if (tool === "request_verification") return "If that email matches a client, a code is on its way.";
  if (tool === "find_my_bookings") return { name: "cancel_booking", input: { proposal_id: null, booking_id: newest("booking_id") } };
  if (result.includes("Done.")) return "All done.";
  if (result.includes("NOT")) return "Here are the details. Is that right?";
  return "Sorry, something went wrong.";
}

createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    if (request.method !== "POST") return response.end("ready");
    const body = JSON.parse(Buffer.concat(chunks).toString()) as { model: string; messages: Message[]; tools?: unknown };
    // Only the receptionist has tools. Anything else is a win-back draft.
    const next = body.tools ? answer(body.messages) : "Hi there,\n\nIt's been a while, and Sam would love to see you again.";
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({
      id: `msg_${randomUUID()}`, type: "message", role: "assistant", model: body.model, stop_sequence: null,
      content: typeof next === "string"
        ? [{ type: "text", text: next }] : [{ type: "tool_use", id: `toolu_${randomUUID()}`, ...next }],
      stop_reason: typeof next === "string" ? "end_turn" : "tool_use",
      usage: { input_tokens: 100, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    }));
  });
}).listen(Number(process.env.PORT));
