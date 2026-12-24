import { mkdir, writeFile } from "node:fs/promises";
import { afterAll, afterEach, beforeEach } from "vitest";
import { enterCode, sendMessage } from "@/ai/chat";
import { claude } from "@/ai/claude";
import type { ChatView } from "@/core/chat";
import { formatTime, londonDate } from "@/core/time";
import { pool } from "@/db/connection";
import { env } from "@/env";
import { browser, outbox } from "../integration/chat-helpers";
import { admin, createShop, type TestShop } from "../integration/fixtures";

// Real conversations with the real AI. What counts is what ends up in the
// database, because the wording is different every time. It is always midday on
// Monday 3 March 2031, and the shop is closed on Sundays and Mondays.

export type LiveShop = TestShop & { fade: string; beard: string };

export const ME = "I'm Alex Test, alex@example.com";
export const at = (day: number, time: string) => new Date(`2031-03-${String(day).padStart(2, "0")}T${time}:00Z`);

async function createLiveShop(): Promise<LiveShop> {
  const shop = await createShop();
  await admin`update app.barbers set display_name = case id when ${shop.barbers[0]}::uuid then 'Marcus' else 'Yusuf' end
              where shop_id = ${shop.id}`;
  const rows = await admin<{ id: string }[]>`insert into app.services ${admin([
    { shop_id: shop.id, name: "Skin fade", duration_minutes: 45, price_pence: 2800 },
    { shop_id: shop.id, name: "Beard trim", duration_minutes: 15, price_pence: 1200 },
  ])} returning id`;
  await admin`insert into app.barber_services (shop_id, barber_id, service_id)
    select b.shop_id, b.id, s.id from app.barbers b join app.services s on s.shop_id = b.shop_id where b.shop_id = ${shop.id}`;
  await admin`insert into app.working_hours (shop_id, barber_id, weekday, kind, start_time, end_time)
    select shop_id, id, day, 'work', '09:00', '19:00' from app.barbers, generate_series(2, 6) as day where shop_id = ${shop.id}`;
  return { ...shop, fade: rows[0]!.id, beard: rows[1]!.id };
}

/**
 * Sets up a shop for each test. Every conversation and what it cost is saved in
 * .live-ai, because the test runner hides what passing tests print.
 */
export function withLiveShop(topic: string) {
  const current: { shop: LiveShop } = { shop: undefined as unknown as LiveShop };
  let micros = 0;
  const report: string[] = [];
  beforeEach(async () => {
    if (!claude()) throw new Error("Put ANTHROPIC_API_KEY in .env.local first. These tests call the real AI and cost money.");
    current.shop = await createLiveShop();
    outbox.sent.length = 0;
  });
  afterEach(async ({ task }) => {
    if (!current.shop) return;
    const [row] = await admin`select coalesce(sum(cost_micros), 0)::integer as cost from app.usage_records where shop_id = ${current.shop.id}`;
    micros += Number(row?.cost);
    const failed = task.result?.state === "fail";
    const talk = `${failed ? "FAILED" : "PASSED"}: ${task.name} (${dollars(Number(row?.cost))})\n${await transcript(current.shop)}`;
    report.push(talk);
    if (failed) console.info(talk);
    await current.shop.remove();
  });
  afterAll(async () => {
    const total = `${env.AI_MODEL}: ${report.length} conversations cost ${dollars(micros)}`;
    await mkdir(".live-ai", { recursive: true });
    await writeFile(`.live-ai/${env.AI_MODEL}-${topic}.txt`, [total, ...report].join("\n\n"));
    await Promise.all([admin.end(), pool().end()]);
  });
  return current;
}

const dollars = (micros: number) => `$${(micros / 1_000_000).toFixed(3)}`;

export function startChat(shop: LiveShop) {
  const { visitor, settled } = browser(shop);
  let view: ChatView | undefined;
  const chat = {
    get paused() { return view?.paused ?? false; },
    get verified() { return view?.verified ?? false; },
    /** Everything the AI has said, for checking facts it must or must not give. */
    get said() { return (view?.messages ?? []).filter((item) => item.author === "ai").map((item) => item.text).join("\n"); },
    get cards() { return view?.messages.at(-1)?.cards ?? []; },
    async say(...texts: string[]) {
      for (const text of texts) {
        const result = await sendMessage(claude(), visitor, text);
        if (!result.ok) throw new Error(`The chat stopped: ${result.error}`);
        visitor.token ??= result.newToken;
        view = result.view;
        await settled();
      }
    },
    /** Answers questions with "nudge" until there are details to agree to, then agrees. */
    async agree(nudge = `Any free time that fits is fine, you choose. ${ME}`) {
      for (let tries = 0; tries < 4; tries += 1) {
        if (chat.cards.some((card) => card.kind === "proposal")) return chat.say("Yes please");
        await chat.say(nudge);
      }
      throw new Error(`Nothing was proposed. The AI said:\n${chat.said}`);
    },
    async enterEmailedCode() {
      const code = /\d{6}/.exec(outbox.sent.at(-1)?.body ?? "")?.[0];
      if (!code) throw new Error(`No code was sent. The AI said:\n${chat.said}`);
      const result = await enterCode(visitor, code);
      if (!result.ok) throw new Error(result.error);
      view = result.view;
    },
  };
  return chat;
}

export const bookings = (shop: LiveShop) => admin`
  select b.*, s.name as service, br.display_name as barber from app.bookings b
  join app.services s on s.id = b.service_id join app.barbers br on br.id = b.barber_id
  where b.shop_id = ${shop.id} order by b.starts_at`;

/** The one booking made by the AI, in a form that is easy to compare. */
export async function booked(shop: LiveShop) {
  const rows = (await bookings(shop)).filter((row) => row.source === "ai");
  if (rows.length !== 1) throw new Error(`Expected one booking, found ${rows.length}`);
  const row = rows[0]!;
  return {
    day: Number(londonDate(row.starts_at).slice(8)), time: formatTime(row.starts_at), pence: row.price_pence as number,
    service: row.service as string, barber: row.barber as string, name: row.name_on_booking as string,
  };
}
export const waiting = (shop: LiveShop) => admin`
  select weekdays, from_date::text, to_date::text from app.waitlist_entries where shop_id = ${shop.id} and status = 'waiting'`;
export const nothingBooked = async (shop: LiveShop) => (await bookings(shop)).length === 0;

/** Someone else's booking, to fill a time or to try to get at. */
export async function fill(shop: LiveShop, day: number, from: string, to: string, barbers: readonly string[] = shop.barbers) {
  return admin<{ id: string }[]>`insert into app.bookings ${admin(barbers.map((barber_id) => ({
    shop_id: shop.id, client_id: shop.client, barber_id, service_id: shop.service, source: "form",
    starts_at: at(day, from), ends_at: at(day, to), price_pence: 2200, name_on_booking: "Test Client",
  })))} returning id`;
}

export async function handoverReason(shop: LiveShop) {
  const [row] = await admin`select handover_reason from app.conversations where shop_id = ${shop.id} and ai_paused`;
  return row?.handover_reason as string | undefined;
}

/** What was said and which tools were called, so a failure needs no second paid run. */
async function transcript(shop: LiveShop) {
  type Block = { type: string; name?: string; input?: unknown; content?: unknown };
  const rows = await admin<{ author: string; content: string; tool_data: { turn?: { content: string | Block[] }[] } | null }[]>`
    select author, content, tool_data from app.messages where shop_id = ${shop.id} order by conversation_id, position`;
  return rows.flatMap(({ author, content, tool_data }) => [
    ...(tool_data?.turn ?? []).flatMap((message) => (Array.isArray(message.content) ? message.content : [])).flatMap((block) =>
      block.type === "tool_use" ? [`  > ${block.name} ${JSON.stringify(block.input)}`]
        : block.type === "tool_result" ? [`  < ${String(block.content).slice(0, 600)}`] : []),
    `${author}: ${content}`,
  ]).join("\n");
}
