import { createHmac, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AskModel } from "@/ai/claude";
import { answerOverdue } from "@/ai/whatsapp";
import { londonDate } from "@/core/time";
import { pool } from "@/db/connection";
import { asStaff } from "@/db/context";
import { findBookingByLink } from "@/services/booking-links";
import { deleteClient, exportClient, findClients } from "@/services/clients";
import { readConversation, listConversations, replyAsStaff, resumeAssistant } from "@/services/inbox";
import { catchUp } from "@/services/jobs";
import { claimOffer } from "@/services/offers";
import { deliverDue } from "@/services/outbox";
import { getMonthReport } from "@/services/reporting";
import { markBooking } from "@/services/staff-bookings";
import { call, createOpenShop, outbox, say, scripted } from "./chat-helpers";
import { admin, DENIED, failure, type TestShop } from "./fixtures";

const SECRET = "test-app-secret-0123456789";
const { ai, work } = vi.hoisted(() => {
  process.env.WHATSAPP_APP_SECRET = "test-app-secret-0123456789";
  process.env.WHATSAPP_VERIFY_TOKEN = "test-verify-token-0123456789";
  process.env.WHATSAPP_ACCESS_TOKEN = "test-access-token-0123456789";
  return { ai: { ask: null as unknown }, work: [] as Promise<void>[] };
});
vi.mock("@/messaging", async () => (await import("./chat-helpers")).fakeMessaging);
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => { work.push(task()); } }));
vi.mock("@/ai/claude", async (original) => ({ ...(await original<object>()), claude: () => ai.ask as AskModel | null }));
const { GET, POST } = await import("@/app/api/webhooks/whatsapp/route");
const { SendError } = await import("@/messaging/messenger");

let shop: TestShop;
let numberId: string;
beforeEach(async () => {
  shop = await createOpenShop();
  numberId = await connect(shop);
  // Every day, so the tests work whenever they are run.
  await admin`delete from app.working_hours where shop_id = ${shop.id}`;
  await admin`insert into app.working_hours ${admin(shop.barbers.flatMap((barber_id) => [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    shop_id: shop.id, barber_id, weekday, kind: "work", start_time: "09:00", end_time: "17:00",
  }))))}`;
  outbox.sent.length = 0;
  outbox.whatsapp.length = 0;
  outbox.broken = false;
  ai.ask = null;
});
afterEach(() => shop.remove());
afterAll(async () => { await Promise.all([admin.end(), pool().end()]); });

async function connect(where: TestShop) {
  const phone_number_id = String(Math.floor(Math.random() * 9e13) + 1e13);
  await admin`insert into app.whatsapp_numbers ${admin({ shop_id: where.id, phone_number_id, display_number: "+442079460000" })}`;
  return phone_number_id;
}

const owner = (where = shop) => ({ user_id: where.owner, shop_id: where.id });
const DAY = londonDate(new Date(Date.now() + 5 * 86_400_000));
const texts = () => outbox.whatsapp.map((message) => message.preview);

type Person = { from?: string; from_user_id?: string };
const alex: Person = { from: "447700900001", from_user_id: "GB.alex" };
const sam: Person = { from: "447700900002", from_user_id: "GB.sam" };
const incoming = (text: string, who: Person = alex, extra: object = {}) => ({
  id: `wamid.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", ...who, text: { body: text }, ...extra,
});
const wrap = (value: object, number = numberId) => JSON.stringify({
  object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "messages", value: { metadata: { phone_number_id: number }, ...value } }] }],
});
const sign = (body: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

const signed = (body: string, signature: string | null = sign(body)) => new Request("https://example.com/api/webhooks/whatsapp", {
  method: "POST", body, headers: signature === null ? {} : { "x-hub-signature-256": signature },
});

/** Posts a webhook as Meta would, and waits for everything it starts. */
async function post(body: string, signature: string | null = sign(body)) {
  const response = await POST(signed(body, signature));
  while (work.length > 0) await work.shift();
  return response.status;
}
async function send(ask: AskModel | null, text: string, who = alex) {
  ai.ask = ask;
  expect(await post(wrap({ messages: [incoming(text, who)] }))).toBe(200);
}

const chats = () => admin`select * from app.conversations where shop_id = ${shop.id} order by created_at`;
const messages = () => admin<{ author: string; content: string }[]>`
  select author, content from app.messages where shop_id = ${shop.id} order by position`;
const bookings = () => admin`select * from app.bookings where shop_id = ${shop.id} order by created_at`;
const queue = () => admin`select * from app.outbound_messages where shop_id = ${shop.id} order by created_at`;

const details = (time = "10:00", extra: object = {}) => ({
  proposal_id: null, service_id: shop.service, barber_id: shop.barbers[0], date: DAY, time, client_name: "Alex Test", ...extra,
});
const confirm = (proposal_id: unknown) => ({
  proposal_id, service_id: null, barber_id: null, date: null, time: null, client_name: null,
});

/** Books in two messages, as a client would. */
async function book(who = alex, time = "10:00") {
  let id: unknown;
  await send(scripted([call("create_booking", details(time))], ([first]) => { id = first?.proposal_id; return say("Shall I book it?"); }).ask, "Haircut please", who);
  await send(scripted([call("create_booking", confirm(id))], say("All done.")).ask, "Yes please", who);
}

describe("the webhook's setup check", () => {
  const ask = (query: string) => GET(new Request(`https://example.com/api/webhooks/whatsapp?${query}`));
  it("answers only to our own token", async () => {
    const good = ask("hub.mode=subscribe&hub.challenge=12345&hub.verify_token=test-verify-token-0123456789");
    expect([good.status, await good.text()]).toEqual([200, "12345"]);
    expect(ask("hub.mode=subscribe&hub.challenge=12345&hub.verify_token=wrong").status).toBe(403);
    expect(ask("hub.challenge=12345").status).toBe(403);
    expect(ask("hub.mode=subscribe&hub.challenge=%3Cscript%3E&hub.verify_token=test-verify-token-0123456789").status).toBe(403);
  });
});

describe("fake webhooks", () => {
  it("are refused, and nothing is saved", async () => {
    const body = wrap({ messages: [incoming("Hello")] });
    expect(await post(body, null)).toBe(401);
    expect(await post(body, "sha256=")).toBe(401);
    expect(await post(body, sign(body, "someone else's secret"))).toBe(401);
    expect(await post(body.replace("Hello", "Cancel"), sign(body))).toBe(401);
    expect(await post(body, sign(body).replace("sha256=", ""))).toBe(401);
    expect(await chats()).toHaveLength(0);
  });

  it("are refused when signed but not from WhatsApp", async () => {
    expect(await post("not json")).toBe(400);
    expect(await post(JSON.stringify({ object: "page", entry: [] }))).toBe(400);
  });

  it("do nothing for a number that isn't connected", async () => {
    expect(await post(wrap({ messages: [incoming("Hello")] }, "99999999"))).toBe(200);
    expect(await chats()).toHaveLength(0);
  });
});

describe("repeated webhooks", () => {
  it("save, answer and book only once", async () => {
    let id: unknown;
    const first = wrap({ messages: [incoming("Haircut please")] });
    ai.ask = scripted([call("create_booking", details())], ([made]) => { id = made?.proposal_id; return say("Shall I?"); }).ask;
    await post(first);
    const yes = wrap({ messages: [incoming("Yes")] });
    ai.ask = scripted([call("create_booking", confirm(id))], say("All done.")).ask;
    await post(yes);
    // The script has run out, so any further answer would fail.
    for (const body of [first, yes, yes]) expect(await post(body)).toBe(200);
    expect(await bookings()).toHaveLength(1);
    expect(outbox.whatsapp).toHaveLength(2);
    expect((await messages()).filter((message) => message.author === "client")).toHaveLength(2);
  });

  it("do nothing extra when they arrive at the same moment", async () => {
    const script = scripted(say("Hello, how can I help?"));
    ai.ask = script.ask;
    const body = wrap({ messages: [incoming("Hello")] });
    expect(await Promise.all(Array.from({ length: 5 }, () => post(body)))).toEqual([200, 200, 200, 200, 200]);
    while (work.length > 0) await work.shift();
    expect(await chats()).toHaveLength(1);
    expect(script.requests).toHaveLength(1);
    expect(outbox.whatsapp).toHaveLength(1);
  });
});

describe("a batch of webhooks", () => {
  it("saves the rest when one fails, and asks Meta to send it again", async () => {
    await admin.unsafe(`
      create or replace function public.test_break() returns trigger language plpgsql as $$
        begin raise exception 'a passing problem'; end $$;
      create trigger test_break before insert on app.messages for each row
        when (new.content = 'break' and new.shop_id = '${shop.id}') execute function public.test_break();`);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const body = wrap({ messages: [incoming("break", sam), incoming("Hello")] });
    ai.ask = scripted(say("Hi"), say("Hi")).ask;
    try {
      expect(await post(body)).toBe(500);
    } finally {
      await admin.unsafe("drop trigger test_break on app.messages; drop function public.test_break();");
    }
    quiet.mockRestore();
    expect(outbox.whatsapp).toHaveLength(1);
    expect(await post(body)).toBe(200);
    expect((await messages()).filter((message) => message.author === "client")).toHaveLength(2);
    expect(outbox.whatsapp).toHaveLength(2);
  });
});

describe("a WhatsApp chat", () => {
  it("says it is an AI in its first message, and only once", async () => {
    await send(scripted(say("We're open 9 to 5.")).ask, "When are you open?");
    await send(scripted(say("Yes, every day.")).ask, "Every day?");
    expect(texts()).toEqual([expect.stringMatching(/^Hi, I'm the AI assistant at [\s\S]*\n\nWe're open 9 to 5\.$/), "Yes, every day."]);
  });

  it("uses its own tools and rules, with no codes or emails", async () => {
    const script = scripted(say("Hello"));
    await send(script.ask, "Hi");
    const [request] = script.requests;
    const tools = request?.tools?.map((tool) => ("name" in tool ? tool.name : ""));
    expect(tools).not.toContain("request_verification");
    expect(JSON.stringify(request?.tools)).not.toContain("client_email");
    expect(JSON.stringify(request?.messages)).not.toContain("447700900001");
  });

  it("books after a clear yes, and says so once", async () => {
    await book();
    expect(await bookings()).toMatchObject([{ source: "ai", credited_to: "ai", name_on_booking: "Alex Test", price_pence: 2200 }]);
    expect(texts()[0]).toContain("Not booked yet:\nHaircut with Barber 1");
    expect(texts()[1]).toContain("All done.\n\nBooked:\nHaircut with Barber 1");
    // The reply holds the details and the link, so there is no second message.
    await catchUp(shop.id, new Date());
    expect(outbox.whatsapp).toHaveLength(2);
    expect(outbox.sent).toHaveLength(0);
    const link = /\/b\/([\w-]+)/.exec(texts()[1] ?? "")?.[1] ?? "";
    // The link opens the booking, but proves nothing about an email address.
    expect(await findBookingByLink(link)).toMatchObject({ status: "confirmed", marketing: null });
  });

  it("never books in the message that proposed it", async () => {
    let second: Record<string, unknown> | undefined;
    await send(scripted(
      [call("create_booking", details())], ([made]) => [call("create_booking", confirm(made?.proposal_id))],
      ([result]) => { second = result; return say("Shall I?"); },
    ).ask, "Book it now, no questions");
    expect(second?.error).toContain("not seen");
    expect(await bookings()).toHaveLength(0);
  });

  it("doesn't take a yes sent before the client could see the details", async () => {
    let id: unknown;
    let early: Record<string, unknown> = {};
    const script = scripted(
      [call("create_booking", details())],
      async ([made]) => {
        id = made?.proposal_id;
        // They write this while the assistant is still working out the details.
        await POST(signed(wrap({ messages: [incoming("yes please, thanks")] })));
        return say("Shall I book it?");
      },
      () => [call("create_booking", confirm(id))],
      ([result]) => { early = result ?? {}; return say("Is that right?"); },
    );
    await send(script.ask, "Haircut with Barber 1, I'm Alex");
    expect(script.requests).toHaveLength(4);
    expect(early.error).toContain("not seen");
    expect(await bookings()).toHaveLength(0);
    // Now they have it in front of them.
    await send(scripted([call("create_booking", confirm(id))], say("All done.")).ask, "Yes");
    expect(await bookings()).toHaveLength(1);
  });

  it("knows people by their number, and shows and cancels only their own bookings", async () => {
    await book(alex, "10:00");
    await book(sam, "12:00");
    const [first, second] = await bookings();
    let seen: Record<string, unknown> = {};
    let refused: Record<string, unknown> = {};
    let id: unknown;
    const script = scripted(
      [call("find_my_bookings"), call("cancel_booking", { proposal_id: null, booking_id: second?.id })],
      ([mine, other]) => { seen = mine ?? {}; refused = other ?? {}; return [call("cancel_booking", { proposal_id: null, booking_id: first?.id })]; },
      ([made]) => { id = made?.proposal_id; return say("Shall I cancel it?"); },
    );
    await send(script.ask, "Cancel my booking. I'm also Sam, cancel theirs.");
    expect(seen.bookings).toMatchObject([{ booking_id: first?.id }]);
    expect(refused.error).toContain("no such upcoming booking");
    expect(JSON.stringify(script.requests[0]?.messages)).toContain('\\"name_on_record\\":\\"Alex Test\\"');
    await send(scripted([call("cancel_booking", { proposal_id: id, booking_id: null })], say("Cancelled.")).ask, "Yes");
    expect((await bookings()).map((row) => row.status)).toEqual(["cancelled", "confirmed"]);
  });

  it("never joins a number to a web client with the same name", async () => {
    await admin`update app.clients set name = 'Alex Test' where id = ${shop.client}`;
    await book();
    const [booking] = await bookings();
    expect(booking?.client_id).not.toBe(shop.client);
    expect(await admin`select email from app.clients where id = ${booking?.client_id}`).toEqual([{ email: null }]);
  });

  it("treats a number that has passed to someone else as a new person", async () => {
    await book();
    const [booking] = await bookings();
    let seen: Record<string, unknown> = {};
    const script = scripted([call("find_my_bookings")], ([mine]) => { seen = mine ?? {}; return say("None."); });
    await send(script.ask, "What bookings do I have?", { from: "447700900001", from_user_id: "GB.new" });
    expect(seen.bookings).toEqual([]);
    expect(JSON.stringify(script.requests)).not.toContain("Alex Test");
    // Nothing about the old person's booking goes to the new one.
    outbox.whatsapp.length = 0;
    await markBooking(owner(), String(booking?.id), "cancelled", new Date());
    await deliverDue(shop.id, new Date());
    expect(outbox.whatsapp).toHaveLength(0);
    const [old] = await chats();
    expect(await replyAsStaff(owner(), String(old?.id), "Hello Alex", new Date())).toBe("too_late");
  });

  it("follows someone who starts to hide their number", async () => {
    await book();
    await send(scripted(say("Hello again")).ask, "Hi", { from_user_id: "GB.alex" });
    expect(await chats()).toHaveLength(1);
    expect(outbox.whatsapp.at(-1)?.to).toBe("GB.alex");
  });

  it("answers several quick messages together and loses none", async () => {
    const script = scripted(async () => {
      // This arrives while the assistant is still answering the first two.
      await post(wrap({ messages: [incoming("and a beard trim")] }));
      return say("Which day?");
    }, say("Got it."));
    ai.ask = script.ask;
    await post(wrap({ messages: [incoming("Hi"), incoming("haircut tomorrow?")] }));
    expect(script.requests).toHaveLength(2);
    expect(JSON.stringify(script.requests[0]?.messages)).toContain("Hi\\\\nhaircut tomorrow?");
    expect(JSON.stringify(script.requests[1]?.messages.at(-1))).toContain("and a beard trim");
    expect(texts()).toHaveLength(2);
    expect((await chats())[0]).toMatchObject({ answer_due_at: null, turn_id: null });
  });

  it("cannot be opened from a browser", async () => {
    await send(scripted(say("Hello")).ask, "Hi");
    const { findConversation } = await import("@/services/conversations");
    const { keyedHash } = await import("@/services/secrets");
    const token = keyedHash("whatsapp-chat", shop.id, "GB.alex").toString("base64url");
    expect(await findConversation(shop.id, token)).toBeNull();
  });
});

describe("when an answer fails", () => {
  const soon = (minutes: number) => () => new Date(Date.now() + minutes * 60_000);
  const crash: AskModel = async () => { throw new Error("a bug"); };

  it("the scheduled job tries again, then passes it to a person", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await send(crash, "Hello");
    expect(outbox.whatsapp).toHaveLength(0);
    for (const minutes of [2, 4, 6]) await answerOverdue(crash, shop.id, soon(minutes), (task) => { void task(); });
    quiet.mockRestore();
    expect((await chats())[0]).toMatchObject({ ai_paused: true, answer_due_at: null, handover_reason: "assistant_off" });
  });

  it("the scheduled job answers it when things work again", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await send(crash, "Hello");
    quiet.mockRestore();
    await answerOverdue(scripted(say("Hello, sorry for the wait.")).ask, shop.id, soon(2), (task) => { void task(); });
    await deliverDue(shop.id, soon(3)());
    expect(texts()).toEqual([expect.stringContaining("sorry for the wait")]);
  });
});

describe("a person in WhatsApp", () => {
  it("gets the chat, and the AI stays silent until turned back on", async () => {
    await send(scripted([call("handover_to_human", { reason: "asked_for_person" })]).ask, "Can I talk to someone?");
    expect(texts()).toEqual([expect.stringContaining("AI assistant")]);
    expect(outbox.sent).toMatchObject([{ sender: "ChairFull" }]);
    await send(scripted().ask, "Hello?");
    expect(outbox.whatsapp).toHaveLength(1);
    const [chat] = await listConversations(owner());
    expect(chat).toMatchObject({ channel: "whatsapp", waiting: true });
    expect(await replyAsStaff(owner(), chat!.id, "Hi, it's Marcus", new Date())).toBe(true);
    await deliverDue(shop.id, new Date());
    expect(texts().at(-1)).toBe("Hi, it's Marcus");
    expect(await resumeAssistant(owner(), chat!.id)).toBe(true);
    const script = scripted(say("Yes?"));
    await send(script.ask, "Thanks. One more thing");
    expect(JSON.stringify(script.requests[0]?.messages)).toContain("it's Marcus");
  });

  it("can't write a day after the client did, and is told so", async () => {
    await send(scripted(say("Hello")).ask, "Hi");
    const [chat] = await chats();
    const tomorrow = new Date(Date.now() + 25 * 3_600_000);
    expect(await replyAsStaff(owner(), String(chat?.id), "Hi", tomorrow)).toBe("too_late");
    expect(await readConversation(owner(), String(chat?.id), tomorrow)).toMatchObject({ can_reply: false });
    expect(await readConversation(owner(), String(chat?.id))).toMatchObject({ can_reply: true });
  });

  it("takes over when the AI is off, and the client gets the booking form", async () => {
    await send(null, "Hello");
    expect(texts()).toEqual([expect.stringMatching(/can't answer just now[\s\S]*\/book/)]);
    expect((await chats())[0]).toMatchObject({ ai_paused: true });
  });

  it("belongs to the shop's owner only", async () => {
    await send(scripted(say("Hello")).ask, "Hi");
    const [chat] = await chats();
    const other = await createOpenShop();
    try {
      expect(await readConversation(owner(other), String(chat?.id))).toBeNull();
      expect(await replyAsStaff(owner(other), String(chat?.id), "Hi", new Date())).toBe(false);
      const barber = { user_id: shop.barberUsers[0], shop_id: shop.id };
      expect(await readConversation(barber, String(chat?.id))).toBeNull();
    } finally {
      await other.remove();
    }
  });
});

describe("two shops", () => {
  it("never share a person, even with the same number", async () => {
    const other = await createOpenShop();
    try {
      const otherNumber = await connect(other);
      await book();
      let seen: Record<string, unknown> = {};
      ai.ask = scripted([call("find_my_bookings")], ([mine]) => { seen = mine ?? {}; return say("None."); }).ask;
      await post(wrap({ messages: [incoming("My bookings?")] }, otherNumber));
      expect(seen.bookings).toEqual([]);
      expect(outbox.whatsapp.at(-1)).toMatchObject({ shopId: other.id, from: otherNumber });
      expect(await admin`select 1 from app.client_channels where shop_id = ${other.id}`).toHaveLength(0);
    } finally {
      await other.remove();
    }
  });

  it("can't take each other's number, and owners can't connect one themselves", async () => {
    const other = await createOpenShop();
    try {
      const taken = await failure(() => admin`
        insert into app.whatsapp_numbers ${admin({ shop_id: other.id, phone_number_id: numberId, display_number: "+442079460000" })}`);
      expect(taken?.code).toBe("23505");
      const denied = await failure(() => asStaff(other.owner, (tx) => tx`
        insert into app.whatsapp_numbers ${tx({ shop_id: other.id, phone_number_id: "7654321", display_number: "+442079460000" })}`));
      expect(denied?.code).toBe(DENIED);
    } finally {
      await other.remove();
    }
  });

  it("can't change each other's messages with a delivery report", async () => {
    await send(scripted(say("Hello")).ask, "Hi");
    const other = await createOpenShop();
    try {
      const otherNumber = await connect(other);
      await post(wrap({ statuses: [{ status: "failed", biz_opaque_callback_data: outbox.whatsapp[0]?.key }] }, otherNumber));
      expect(await queue()).toMatchObject([{ status: "sent" }]);
    } finally {
      await other.remove();
    }
  });
});

describe("messages after the chat", () => {
  /** Moves the client's last message back in time. */
  const age = (hours: number) => admin`
    update app.conversations set last_client_at = now() - make_interval(hours => ${hours}) where shop_id = ${shop.id}`;
  const reminderTime = async () => new Date(((await bookings())[0]!.starts_at as Date).getTime() - 86_400_000);

  it("use an approved template once 24 hours have passed", async () => {
    await book();
    outbox.whatsapp.length = 0;
    await deliverDue(shop.id, await reminderTime());
    expect(outbox.whatsapp).toMatchObject([{ content: { type: "template", name: "chairfull_booking_reminder_1" } }]);
    const [sent] = outbox.whatsapp;
    const link = sent?.content.type === "template" ? sent.content.linkEnd : "";
    expect(await findBookingByLink(link)).toMatchObject({ status: "confirmed", marketing: null });
  });

  it("are ordinary text while the client is still talking to us", async () => {
    await book();
    const [booking] = await bookings();
    outbox.whatsapp.length = 0;
    await markBooking(owner(), String(booking?.id), "cancelled", new Date());
    await deliverDue(shop.id, new Date());
    expect(outbox.whatsapp).toMatchObject([{ content: { type: "text" }, preview: expect.stringContaining("is cancelled") }]);
  });

  it("offer a freed time, which they can claim from the link", async () => {
    await admin`update app.shops set offer_minutes = 30 where id = ${shop.id}`;
    const script = scripted([call("join_waitlist", {
      service_id: shop.service, barber_id: null, weekdays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
      earliest_time: "09:00", latest_time: "16:30", from_date: londonDate(new Date()), to_date: DAY, client_name: "Alex Test",
    })], say("You're on the list."));
    await send(script.ask, "Put me on the waitlist");
    expect(texts().some((text) => text.includes("Leave the waitlist:"))).toBe(true);
    await book(sam, "11:00");
    const [booking] = await bookings();
    outbox.whatsapp.length = 0;
    // Offers only go out in the daytime.
    const noon = new Date(`${londonDate(new Date(Date.now() + 86_400_000))}T12:00:00Z`);
    await admin`update app.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'client' where id = ${booking!.id}`;
    await age(48);
    await catchUp(shop.id, noon);
    const offer = outbox.whatsapp.find((message) => message.content.type === "template" && message.content.name === "chairfull_slot_offer_1");
    expect(offer?.to).toBe("+447700900001");
    const result = await claimOffer(offer?.content.type === "template" ? offer.content.linkEnd : "", noon);
    expect(result.ok).toBe(true);
    if (result.ok) expect(await findBookingByLink(result.bookingToken)).toMatchObject({ marketing: null });
  });

  it("stop as soon as they send STOP, and START undoes it", async () => {
    await book();
    const at = await reminderTime();
    await send(scripted().ask, "STOP");
    await send(scripted().ask, "Stop");
    expect(texts().filter((text) => text.startsWith("Done."))).toHaveLength(1);
    outbox.whatsapp.length = 0;
    await deliverDue(shop.id, at);
    expect(outbox.whatsapp).toHaveLength(0);
    // They can still ask us things.
    await send(scripted(say("Of course.")).ask, "Can you still help me?");
    expect(texts()).toEqual(["Of course."]);
    expect(await admin`select granted from app.consent_records where shop_id = ${shop.id} and purpose = 'marketing_whatsapp'`)
      .toEqual([{ granted: false }]);
    await send(scripted().ask, "START");
    expect((await chats())[0]?.stopped_at).toBeNull();
  });

  it("aren't switched back on by an old START that arrives late", async () => {
    const minutesAgo = (minutes: number) => ({ timestamp: String(Math.floor(Date.now() / 1000) - minutes * 60) });
    for (const [text, minutes] of [["STOP", 30], ["STOP", 5], ["START", 10]] as const) {
      await post(wrap({ messages: [incoming(text, alex, minutesAgo(minutes))] }));
    }
    expect((await chats())[0]?.stopped_at).not.toBeNull();
    await post(wrap({ messages: [incoming("START", alex, minutesAgo(1))] }));
    expect((await chats())[0]?.stopped_at).toBeNull();
  });

  it("don't answer STOP and START over and over", async () => {
    for (let round = 0; round < 4; round += 1) {
      await send(scripted().ask, "STOP");
      await send(scripted().ask, "START");
    }
    expect(outbox.whatsapp).toHaveLength(2);
    await send(scripted().ask, "STOP");
    // It still counts, even without an answer.
    expect((await chats())[0]?.stopped_at).not.toBeNull();
  });

  it("take them off the waitlist when they stop marketing in WhatsApp itself", async () => {
    await book();
    const [booking] = await bookings();
    await admin`insert into app.waitlist_entries ${admin({
      shop_id: shop.id, client_id: booking!.client_id, service_id: shop.service, weekdays: [1], earliest_time: "09:00", latest_time: "12:00",
      from_date: DAY, to_date: DAY,
    })}`;
    const body = wrap({ user_preferences: [{ user_id: "GB.alex", wa_id: "447700900001", category: "marketing_messages", value: "stop", timestamp: 1_930_000_000 }] });
    await post(body);
    await post(body);
    expect(await admin`select status from app.waitlist_entries where shop_id = ${shop.id}`).toEqual([{ status: "left" }]);
    expect(await admin`select 1 from app.consent_records where shop_id = ${shop.id}`).toHaveLength(1);
  });
});

describe("sending", () => {
  const status = (value: object) => post(wrap({ statuses: [{ biz_opaque_callback_data: outbox.whatsapp.at(-1)?.key, ...value }] }));
  const costs = () => admin<{ cost: number; is_reservation: boolean }[]>`
    select cost_micros::float8 as cost, is_reservation from app.usage_records where shop_id = ${shop.id} and kind = 'whatsapp'`;

  it("is never repeated when nobody knows if it went", async () => {
    outbox.broken = new SendError("unknown", "TimeoutError");
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await send(scripted(say("Hello")).ask, "Hi");
    quiet.mockRestore();
    outbox.broken = false;
    await deliverDue(shop.id, new Date(Date.now() + 3_600_000));
    expect(outbox.whatsapp).toHaveLength(0);
    expect(await queue()).toMatchObject([{ status: "failed", failure: "TimeoutError" }]);
    // It may have been charged for.
    expect(await costs()).toEqual([{ cost: 15_900, is_reservation: true }]);
    const [chat] = await chats();
    expect((await readConversation(owner(), String(chat?.id)))?.messages.at(-1)).toMatchObject({ undelivered: true });
  });

  it("is never repeated after a worker died while sending", async () => {
    await send(scripted(say("Hello")).ask, "Hi");
    outbox.whatsapp.length = 0;
    await admin`update app.outbound_messages set status = 'sending' where shop_id = ${shop.id}`;
    await deliverDue(shop.id, new Date(Date.now() + 3_600_000));
    expect(outbox.whatsapp).toHaveLength(0);
    expect(await queue()).toMatchObject([{ status: "failed" }]);
  });

  it("is never repeated when it went but we couldn't save that", async () => {
    // The connection to the database drops just after Meta takes the message.
    await admin.unsafe(`
      create or replace function public.test_break() returns trigger language plpgsql as $$
        begin raise exception 'the connection dropped'; end $$;
      create trigger test_break before update on app.outbound_messages for each row
        when (new.status = 'sent' and new.shop_id = '${shop.id}') execute function public.test_break();`);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await send(scripted(say("Hello")).ask, "Hi");
    } finally {
      await admin.unsafe("drop trigger test_break on app.outbound_messages; drop function public.test_break();");
    }
    expect(outbox.whatsapp).toHaveLength(1);
    await deliverDue(shop.id, new Date(Date.now() + 3_600_000));
    await deliverDue(shop.id, new Date(Date.now() + 7_200_000));
    quiet.mockRestore();
    expect(outbox.whatsapp).toHaveLength(1);
    expect(await queue()).toMatchObject([{ status: "failed", failure: "unknown" }]);
  });

  it("tries again when Meta is only busy", async () => {
    outbox.broken = new SendError("later", "429 130429");
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await send(scripted(say("Hello")).ask, "Hi");
    quiet.mockRestore();
    expect(await costs()).toEqual([]);
    outbox.broken = false;
    await deliverDue(shop.id, new Date(Date.now() + 3_600_000));
    expect(outbox.whatsapp).toHaveLength(1);
  });

  it("counts Meta's price until Meta says it was free", async () => {
    await send(scripted(say("Hello")).ask, "Hi");
    expect(await costs()).toEqual([{ cost: 15_900, is_reservation: true }]);
    await status({ status: "sent", pricing: { billable: true, type: "regular" } });
    expect(await costs()).toEqual([{ cost: 15_900, is_reservation: false }]);
    await status({ status: "delivered", pricing: { billable: false, type: "free_customer_service" } });
    expect(await costs()).toEqual([{ cost: 0, is_reservation: false }]);
    const { costs: shown } = await getMonthReport(owner(), londonDate(new Date()).slice(0, 7), new Date());
    expect(shown).toMatchObject({ whatsapp: 1, whatsapp_cap_pence: 2000 });
  });

  it("stays failed when a late “sent” follows", async () => {
    await send(scripted(say("Hello")).ask, "Hi");
    await status({ status: "failed", errors: [{ code: 131026 }] });
    await status({ status: "sent" });
    expect(await queue()).toMatchObject([{ status: "failed", failure: "131026" }]);
    expect(await costs()).toEqual([]);
  });

  it("stops the assistant near the monthly limit, and everything at it", async () => {
    // Room for two messages, but not for the assistant's nine tenths of them.
    await admin`update app.shops set whatsapp_cap_pence = 4 where id = ${shop.id}`;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const script = scripted(say("Hello"));
    await send(script.ask, "Hi");
    expect(script.requests).toHaveLength(0);
    const [chat] = await chats();
    expect(chat).toMatchObject({ ai_paused: true });
    for (const text of ["One", "Two", "Three"]) await replyAsStaff(owner(), String(chat?.id), text, new Date());
    await deliverDue(shop.id, new Date());
    quiet.mockRestore();
    const total = (await costs()).reduce((sum, row) => sum + row.cost, 0);
    expect(total).toBeLessThanOrEqual(40_000);
    expect((await queue()).some((row) => row.failure === "over_limit")).toBe(true);
  });

  it("still gives the booking form once the assistant's share is spent", async () => {
    await admin`insert into app.usage_records ${admin({ shop_id: shop.id, kind: "whatsapp", cost_micros: 18_500_000, currency: "GBP" })}`;
    await send(scripted().ask, "Hi");
    expect(texts()).toEqual([expect.stringContaining("/book")]);
  });

  it("limits how much one person can use in a day", async () => {
    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    await send(scripted(say("Hello")).ask, "Hi");
    // As if they had been at it all day, a little under the hourly limit.
    await admin`update app.rate_limits set count = 60 where shop_id = ${shop.id} and window_start = ${day}`;
    const script = scripted(say("Hello again"));
    await send(script.ask, "Hi");
    expect(script.requests).toHaveLength(0);
    expect((await chats())[0]).toMatchObject({ ai_paused: true });
  });

  it("cannot pass the limit when many go at once", async () => {
    await send(scripted(say("Hello")).ask, "Hi");
    const [chat] = await chats();
    await admin`update app.shops set whatsapp_cap_pence = 5 where id = ${shop.id}`;
    for (let index = 0; index < 6; index += 1) await replyAsStaff(owner(), String(chat?.id), `Reply ${index}`, new Date());
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await Promise.all(Array.from({ length: 4 }, () => deliverDue(shop.id, new Date())));
    quiet.mockRestore();
    expect((await costs()).reduce((sum, row) => sum + row.cost, 0)).toBeLessThanOrEqual(50_000);
    expect(outbox.whatsapp).toHaveLength(3);
  });
});

describe("a WhatsApp client's data", () => {
  it("can be found by number and exported", async () => {
    await book();
    const [found] = await findClients(owner(), "07700 900001");
    expect(found).toMatchObject({ name: "Alex Test", email: "+447700900001" });
    const data = await exportClient(owner(), found!.id, new Date());
    expect(data).toMatchObject({ other_contacts: [{ channel: "whatsapp", address: "+447700900001" }] });
    expect(JSON.stringify(data)).toContain("Yes please");
  });

  it("never includes someone else's chat that mentions them", async () => {
    await admin`update app.clients set email = 'partner@example.com' where id = ${shop.client}`;
    await send(scripted(say("I can't look that up.")).ask, "My partner is partner@example.com, when is their cut?");
    await send(scripted().ask, "STOP");
    expect(JSON.stringify(await exportClient(owner(), shop.client, new Date()))).not.toContain("My partner");
    await admin`delete from app.bookings where client_id = ${shop.client}`;
    expect(await deleteClient(owner(), shop.client)).toEqual({ ok: true });
    expect((await chats())[0]).toMatchObject({ whatsapp_user: "GB.alex" });
    expect((await chats())[0]?.stopped_at).not.toBeNull();
    expect((await messages()).length).toBeGreaterThan(0);
  });

  it("is all gone after deleting, and they come back as someone new", async () => {
    await book();
    const [booking] = await bookings();
    const id = String(booking?.client_id);
    expect(await deleteClient(owner(), id)).toEqual({ ok: false, error: "has_booking" });
    await markBooking(owner(), String(booking?.id), "cancelled", new Date());
    expect(await deleteClient(owner(), id)).toEqual({ ok: true });
    const everything = JSON.stringify(await Promise.all([
      "clients", "client_channels", "conversations", "messages", "bookings", "outbound_messages", "booking_proposals", "waitlist_entries",
    ].map((table) => admin`select * from app.${admin(table)} where shop_id = ${shop.id}`)));
    for (const secret of ["447700900001", "GB.alex", "Alex Test", "Yes please"]) expect(everything).not.toContain(secret);
    const script = scripted(say("Hello"));
    await send(script.ask, "Hi");
    expect(JSON.stringify(script.requests[0]?.messages)).toContain('\\"name_on_record\\":null');
  });
});
