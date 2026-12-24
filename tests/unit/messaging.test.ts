import { afterEach, describe, expect, it, vi } from "vitest";
import {
  asksToStart, asksToStop, appointmentParams, cardText, fillTemplate, messageMicros, noticeText, templateId, TEMPLATES, windowIsOpen,
  type TemplateName,
} from "@/core/whatsapp";
import { readWebhook } from "@/core/whatsapp-webhook";
import { SendError } from "@/messaging/messenger";
import { resendMessenger } from "@/messaging/resend";
import { metaSender, templateRequest } from "@/messaging/whatsapp";

afterEach(() => vi.unstubAllGlobals());

/** Answers the next call as the provider would, and records what was sent. */
function provider(answer: Response | Error) {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  vi.stubGlobal("fetch", async (url: string, options: { headers: Record<string, string>; body: string }) => {
    calls.push({ url, headers: options.headers, body: JSON.parse(options.body) });
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return calls;
}
const problem = async (work: Promise<unknown>) => {
  const error = await work.then(() => null, (reason: unknown) => reason);
  if (!(error instanceof SendError)) throw new Error("Expected a SendError");
  return error;
};

describe("sending email with Resend", () => {
  const send = (extra: object = {}) => resendMessenger({ apiKey: "re_secret", from: "bookings@example.com" }).send({
    shopId: "shop", channel: "email", sender: "Northgate Barbers", to: "alex@example.com", subject: "Booked", body: "Text", key: "key-1", ...extra,
  });

  it("sends plain text with a key that stops a repeat", async () => {
    const calls = provider(Response.json({ id: "email-1" }));
    expect(await send()).toBe("email-1");
    expect(calls).toMatchObject([{
      url: "https://api.resend.com/emails", headers: { "Idempotency-Key": "key-1", Authorization: "Bearer re_secret" },
      body: { from: "Northgate Barbers <bookings@example.com>", to: ["alex@example.com"], subject: "Booked", text: "Text" },
    }]);
    expect(calls[0]?.body).not.toHaveProperty("html");
    expect(calls[0]?.body).not.toHaveProperty("headers");
  });

  it("gives marketing emails a one-click unsubscribe", async () => {
    const calls = provider(Response.json({ id: "email-1" }));
    await send({ unsubscribeUrl: "https://example.com/stop" });
    expect(calls[0]?.body.headers).toEqual({
      "List-Unsubscribe": "<https://example.com/stop>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });

  it("never lets a shop's name change who an email is from", async () => {
    const calls = provider(Response.json({ id: "email-1" }));
    await send({ sender: "Bank <pay@evil.example>,\r\nBcc: all@example.com" });
    expect(calls[0]?.body.from).toBe("Bank pay evil example Bcc all example com <bookings@example.com>");
  });

  it.each([
    [429, "rate_limit_exceeded", "later"], [429, "daily_quota_exceeded", "later"], [500, "application_error", "later"],
    [409, "concurrent_idempotent_requests", "later"], [409, "invalid_idempotent_request", "refused"],
    [403, "validation_error", "refused"], [401, "missing_api_key", "refused"], [422, "invalid_parameter", "refused"],
  ])("answers %i %s with %s", async (status, name, outcome) => {
    provider(Response.json({ name, message: "alex@example.com is wrong" }, { status }));
    const error = await problem(send());
    expect(error.outcome).toBe(outcome);
    // The provider's words can hold an address, so they never reach our logs.
    expect(`${error.message}${error.reason}`).not.toContain("alex@");
  });

  it("doesn't know what happened when the connection drops", async () => {
    provider(new TypeError("network"));
    expect((await problem(send())).outcome).toBe("unknown");
  });
});

describe("sending WhatsApp messages with Meta", () => {
  const send = (extra: object = {}) => metaSender("token").send({
    shopId: "shop", channel: "whatsapp", from: "12345", to: "+447700900001", key: "key-1", preview: "Hello",
    content: { type: "text", body: "Hello" }, ...extra,
  });

  it("sends text to a number, with our own id to match the news to", async () => {
    const calls = provider(Response.json({ messages: [{ id: "wamid.1" }] }));
    expect(await send()).toBe("wamid.1");
    expect(calls).toMatchObject([{
      url: "https://graph.facebook.com/v27.0/12345/messages",
      body: { to: "+447700900001", type: "text", text: { body: "Hello" }, biz_opaque_callback_data: "key-1" },
    }]);
  });

  it("writes to someone who hides their number by Meta's id", async () => {
    const calls = provider(Response.json({ messages: [{ id: "wamid.1" }] }));
    await send({ to: "GB.1349" });
    expect(calls[0]?.body).toMatchObject({ recipient: "GB.1349" });
    expect(calls[0]?.body).not.toHaveProperty("to");
  });

  it("fills in a template and its button", async () => {
    const calls = provider(Response.json({ messages: [{ id: "wamid.1" }] }));
    await send({ content: { type: "template", name: "a_template", params: ["One", "Two"], linkEnd: "private" } });
    expect(calls[0]?.body.template).toEqual({
      name: "a_template", language: { code: "en_GB" }, components: [
        { type: "body", parameters: [{ type: "text", text: "One" }, { type: "text", text: "Two" }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "private" }] },
      ],
    });
  });

  it.each([[429, 130429, "later"], [500, 131000, "later"], [400, 131047, "refused"], [401, 190, "refused"], [400, 132001, "refused"]])(
    "answers %i with code %i as %s", async (status, code, outcome) => {
      provider(Response.json({ error: { code, message: "about +447700900001" } }, { status }));
      const error = await problem(send());
      expect(error.outcome).toBe(outcome);
      expect(`${error.message}${error.reason}`).not.toContain("7700");
    });

  it("doesn't know what happened after a timeout or an answer it can't read", async () => {
    provider(new DOMException("slow", "TimeoutError"));
    expect((await problem(send())).outcome).toBe("unknown");
    provider(new Response("<html>", { status: 502 }));
    expect((await problem(send())).outcome).toBe("unknown");
  });
});

describe("WhatsApp's rules", () => {
  it("allow ordinary messages for just under 24 hours", () => {
    const last = new Date("2031-03-03T12:00:00Z");
    expect(windowIsOpen(last, new Date("2031-03-04T11:50:00Z"))).toBe(true);
    expect(windowIsOpen(last, new Date("2031-03-04T11:56:00Z"))).toBe(false);
    expect(windowIsOpen(null, last)).toBe(false);
  });

  it("count messages at Meta's prices, and the dearest one abroad", () => {
    expect(messageMicros("+447700900001", "service")).toBe(15_900);
    expect(messageMicros("+447700900001", "marketing")).toBe(45_800);
    expect(messageMicros("+4915112345678", "utility")).toBe(39_700);
    expect(messageMicros("GB.1349", "service")).toBe(39_700);
  });

  it("read STOP only when it is the whole message", () => {
    for (const text of ["STOP", "stop.", " Stop all ", "Unsubscribe", "opt out"]) expect(asksToStop(text), text).toBe(true);
    for (const text of ["can I stop by at 3?", "stop charging me", "don't stop"]) expect(asksToStop(text), text).toBe(false);
    expect(asksToStart("Start!")).toBe(true);
    expect(asksToStart("when do you start")).toBe(false);
  });
});

describe("WhatsApp templates", () => {
  const names = Object.keys(TEMPLATES) as TemplateName[];

  it.each(names)("%s meets Meta's rules", (name) => {
    const { body, example, button } = TEMPLATES[name];
    const used = [...body.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1]));
    // Numbered from 1 with none missing, and an example for each.
    expect(used).toEqual(example.map((_, index) => index + 1));
    expect(body).not.toMatch(/^\{\{|\}\}$|\n/);
    expect(body.length).toBeLessThanOrEqual(1024);
    expect(button.length).toBeLessThanOrEqual(25);
    expect(templateId(name)).toMatch(/^[a-z0-9_]+$/);
  });

  it.each(names)("%s is sent to Meta with an example for every gap", (name) => {
    const request = templateRequest(name, "https://example.com");
    expect(request).toMatchObject({ name: templateId(name), language: "en_GB", category: "UTILITY" });
    expect(JSON.stringify(request)).toContain(`https://example.com${TEMPLATES[name].path}{{1}}`);
  });

  it("say the same thing as text, with the button as a link", () => {
    const params = appointmentParams({
      shop: "Test  Shop\n", service: "Haircut", barber: "Marcus", starts_at: new Date("2031-07-01T09:00:00Z"), price_pence: 2250,
    });
    expect(fillTemplate({ template: "booking_confirmed", params })).toBe(
      "You're booked in at Test Shop: Haircut with Marcus on Tuesday 1 July at 10:00, for £22.50. Use the button to see, move or cancel it.");
    const text = noticeText({ template: "booking_confirmed", params, linkEnd: "abc" }, "https://example.com");
    expect(text).toContain("See your booking:\nhttps://example.com/b/abc");
    expect(text).not.toContain("button");
  });

  it("write out the boxes the chat page would show", () => {
    const appointment = { service: "Haircut", barber: "Marcus", starts_at: "2031-03-04T10:00:00Z", ends_at: "2031-03-04T10:30:00Z", price_pence: 2200 };
    const show = (card: Parameters<typeof cardText>[0]) => cardText(card, "https://example.com", "shop");
    expect(show({ kind: "proposal", action: "book", appointment, was: null, name: "Alex" }))
      .toBe("Not booked yet:\nHaircut with Marcus\nTuesday 4 March at 10:00\n£22, paid at the shop");
    expect(show({ kind: "done", action: "book", appointment, link: "/b/abc" })).toContain("https://example.com/b/abc");
    expect(show({ kind: "form" })).toContain("https://example.com/s/shop/book");
    expect(show({ kind: "code" })).toBeNull();
  });
});

describe("reading a WhatsApp webhook", () => {
  const wrap = (value: object) => ({
    object: "whatsapp_business_account",
    entry: [{ id: "1", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "1234567" }, ...value } }] }],
  });
  const text = { id: "wamid.1", timestamp: "1930000000", type: "text", from: "447700900001", from_user_id: "GB.1", text: { body: "Hello" } };

  it("reads who wrote, and to which number", () => {
    expect(readWebhook(wrap({ messages: [text] }))).toEqual([{
      kind: "message", numberId: "1234567", id: "wamid.1", user: "GB.1", to: "+447700900001", text: "Hello", at: new Date(1_930_000_000_000),
    }]);
  });

  it("manages when the number is hidden, but not without Meta's id for the person", () => {
    const number = { ...text, from_user_id: undefined };
    const hidden = { ...text, from: undefined };
    expect(readWebhook(wrap({ messages: [number, hidden] }))).toMatchObject([
      { kind: "unknown_sender" }, { user: "GB.1", to: "GB.1" },
    ]);
  });

  it("skips what it can't read without losing the rest", () => {
    const events = readWebhook(wrap({ messages: [null, { id: 5 }, { ...text, type: "reaction" }, { ...text, id: "wamid.2" }], statuses: ["?"] }));
    expect(events).toMatchObject([{ id: "wamid.2" }]);
  });

  it("names what it can't open, and shortens very long messages", () => {
    const rest = { ...text, text: undefined };
    const events = readWebhook(wrap({ messages: [
      { ...rest, type: "image", image: { caption: "Like this?" } }, { ...rest, type: "audio" }, { ...rest, type: "hologram" },
      { ...text, text: { body: "a\0".repeat(3000) } },
    ] }));
    expect(events?.map((event) => (event.kind === "message" ? event.text.slice(0, 30) : ""))).toEqual([
      "[Photo] Like this?", "[Voice message]", "[Something we can't show]", "a".repeat(30),
    ]);
    expect(events?.[3]).toMatchObject({ text: "a".repeat(1000) });
  });

  it("reads news of our own messages", () => {
    const key = "7f1c1f7e-5a86-4f3b-9d5f-0a2a3f3b1c11";
    expect(readWebhook(wrap({ statuses: [
      { status: "sent", biz_opaque_callback_data: key, pricing: { type: "free_customer_service" } },
      { status: "failed", biz_opaque_callback_data: key, errors: [{ code: 131026 }] },
      { status: "sent", biz_opaque_callback_data: "not ours" },
    ] }))).toEqual([
      { kind: "status", numberId: "1234567", key, status: "sent", charged: false, failure: null },
      { kind: "status", numberId: "1234567", key, status: "failed", charged: null, failure: "131026" },
    ]);
  });

  it.each([null, "text", {}, { object: "page", entry: [] }])("refuses %j", (body) => expect(readWebhook(body)).toBeNull());
});
