import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftWinback } from "@/ai/winback";
import { costMicros } from "@/core/ai-cost";
import { addDays, londonInstant } from "@/core/time";
import { pool } from "@/db/connection";
import { env } from "@/env";
import { bookOnline, type OnlineBooking } from "@/services/bookings";
import { findUnsubscribe, optOutForClient, unsubscribe } from "@/services/consent";
import { deliverDue } from "@/services/outbox";
import { getMonthReport } from "@/services/reporting";
import { getClientRules, updateClientRules } from "@/services/shop";
import {
  approveMessage, dismissClient, factsForDraft, latestMessage, listOverdue, saveDraft,
} from "@/services/winback";
import { createOpenShop, later as after, outbox, say, scripted } from "./chat-helpers";
import { admin, at, createShop, failure, OVERLAP, someoneIsWaiting, type TestShop } from "./fixtures";

vi.mock("@/messaging", async () => (await import("./chat-helpers")).fakeMessaging);

const now = new Date("2031-03-03T12:00:00Z");
const today = "2031-03-03";
const later = (minutes: number) => after(minutes, now);
const DAY = 1440;
const TEXT = "Hi there, it's been a while. We'd love to see you.";

let shop: TestShop;
beforeEach(async () => {
  shop = await createOpenShop();
  outbox.sent.length = 0;
  outbox.broken = false;
});
afterEach(async () => { vi.restoreAllMocks(); await shop.remove(); });
afterAll(async () => { await Promise.all([admin.end(), pool().end()]); });

const owner = () => ({ user_id: shop.owner, shop_id: shop.id });

/** Finished visits this many days ago. */
const visited = (client: string, ...daysAgo: number[]) => admin`insert into app.bookings ${admin(daysAgo.map((days) => {
  const starts_at = londonInstant(addDays(today, -days), 600);
  return {
    shop_id: shop.id, client_id: client, barber_id: shop.barbers[0], service_id: shop.service, starts_at,
    ends_at: new Date(starts_at.getTime() + 30 * 60_000), price_pence: 2200, name_on_booking: "Test Client",
    source: "staff", status: "completed",
  };
}))}`;
const consent = (client: string, granted = true) => admin`insert into app.consent_records ${admin({
  shop_id: shop.id, client_id: client, purpose: "marketing_email", granted, wording: "Test", source: "test",
})}`;
/** The shop's client, 40 days after a visit, when every 20 is usual. */
async function overdue() {
  await visited(shop.client, 80, 60, 40);
  await consent(shop.client);
}
const messages = () => admin`select * from app.winback_messages where shop_id = ${shop.id} order by created_at`;
async function draft(when = now) {
  expect(await saveDraft(owner(), shop.client, { text: TEXT, by: "ai" }, when)).toEqual({ ok: true });
  return (await messages()).at(-1)!.id as string;
}
/** Drafts, approves and sends, and returns the two private links. */
async function send(when = now) {
  const id = await draft(when);
  expect(await approveMessage(owner(), id, TEXT, when)).toEqual({ ok: true });
  await deliverDue(shop.id, when);
  const body = outbox.sent.at(-1)?.body ?? "";
  return {
    id, invite: /invite=([\w-]{43})/.exec(body)?.[1] ?? "", stop: /\/unsubscribe\/([\w-]{43})/.exec(body)?.[1] ?? "",
  };
}
const addBooking = (extra: Record<string, unknown> = {}) => admin`insert into app.bookings ${admin({
  shop_id: shop.id, client_id: shop.client, barber_id: shop.barbers[0], service_id: shop.service,
  starts_at: at("10:00"), ends_at: at("10:30"), price_pence: 2200, name_on_booking: "Test Client", source: "form", ...extra,
})}`;

describe("finding overdue clients", () => {
  it("lists an overdue client, and says who can't be emailed", async () => {
    await visited(shop.client, 80, 60, 40);
    expect(await listOverdue(owner(), now)).toMatchObject([{ id: shop.client, gapDays: 20, daysSince: 40, blocked: "no_consent" }]);
    await consent(shop.client);
    expect(await listOverdue(owner(), now)).toMatchObject([{ blocked: null }]);
    // The newest choice is the one that counts.
    await consent(shop.client, false);
    expect(await listOverdue(owner(), now)).toMatchObject([{ blocked: "no_consent" }]);
  });

  it("counts two services on one day as one visit", async () => {
    await visited(shop.client, 60, 40);
    await addBooking({ status: "completed", starts_at: londonInstant(addDays(today, -40), 700), ends_at: londonInstant(addDays(today, -40), 730) });
    await consent(shop.client);
    expect(await listOverdue(owner(), now)).toEqual([]);
  });

  it("leaves out no-shows, and anyone with a booking to come or still to be marked", async () => {
    await overdue();
    await addBooking({ status: "no_show", starts_at: londonInstant(addDays(today, -5), 600), ends_at: londonInstant(addDays(today, -5), 630) });
    expect(await listOverdue(owner(), now)).toHaveLength(1);
    await addBooking({ starts_at: londonInstant(addDays(today, -2), 600), ends_at: londonInstant(addDays(today, -2), 630) });
    expect(await listOverdue(owner(), now)).toEqual([]);
    await admin`delete from app.bookings where shop_id = ${shop.id} and status = 'confirmed'`;
    await addBooking();
    expect(await listOverdue(owner(), now)).toEqual([]);
  });

  it("follows the owner's own setting", async () => {
    await overdue();
    await updateClientRules(owner(), { cancel_cutoff_minutes: 60, overdue_multiplier: 2.5 });
    expect(await getClientRules(owner())).toEqual({ cancel_cutoff_minutes: 60, overdue_multiplier: 2.5 });
    expect(await listOverdue(owner(), now)).toEqual([]);
  });

  it("hides someone for 30 days after \"not this time\"", async () => {
    await overdue();
    expect(await dismissClient(owner(), shop.client, now)).toEqual({ ok: true });
    expect(await listOverdue(owner(), later(29 * DAY))).toEqual([]);
    expect(await saveDraft(owner(), shop.client, { text: TEXT, by: "ai" }, later(5))).toMatchObject({ ok: false });
    expect(await listOverdue(owner(), later(31 * DAY))).toHaveLength(1);
  });
});

describe("drafting", () => {
  it("asks the AI without saying who the client is, and records the cost", async () => {
    await overdue();
    const facts = await factsForDraft(owner(), shop.client, now);
    expect(facts).toMatchObject({ service: "Haircut", barber: "Barber 1", weeksAway: 6 });
    const ai = scripted(say(TEXT));
    expect(await draftWinback(shop.id, facts!, now, ai.ask)).toEqual({ text: TEXT, by: "ai" });
    const asked = JSON.stringify(ai.requests);
    expect(asked).not.toContain("Test Client");
    expect(asked).not.toContain("client@example.com");
    // Counted at the price of the model that wrote it, not the chat's.
    const model = env.AI_DRAFT_MODEL;
    expect(ai.requests.map((request) => request.model)).toEqual([model]);
    const cost = costMicros(model, { input: 100, cacheWrite: 0, cacheRead: 1000, output: 10 });
    const usage = await admin`select kind, model, is_reservation, conversation_id, cost_micros::integer as cost from app.usage_records where shop_id = ${shop.id}`;
    expect([...usage]).toEqual([{ kind: "ai", model, is_reservation: false, conversation_id: null, cost }]);
  });

  it("uses plain wording when the AI is off, fails, or makes something up", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await overdue();
    const facts = (await factsForDraft(owner(), shop.client, now))!;
    for (const ask of [
      null, scripted(say("Hi there, come back for a free haircut this week.")).ask, scripted({ stop: "refusal" }).ask,
    ]) {
      expect(await draftWinback(shop.id, facts, now, ask)).toMatchObject({ by: "template", text: expect.stringContaining("Barber 1") });
    }
  });

  it("spends nothing once the month's budget has gone", async () => {
    await overdue();
    await admin`update app.shops set ai_cap_pence = 0 where id = ${shop.id}`;
    const ai = scripted(say(TEXT));
    const facts = (await factsForDraft(owner(), shop.client, now))!;
    expect(await draftWinback(shop.id, facts, now, ai.ask)).toMatchObject({ by: "template" });
    expect(ai.requests).toHaveLength(0);
  });

  it("keeps one draft when the button is pressed twice", async () => {
    await overdue();
    await Promise.all([1, 2, 3].map(() => saveDraft(owner(), shop.client, { text: TEXT, by: "ai" }, now)));
    expect(await messages()).toHaveLength(1);
  });
});

describe("sending", () => {
  it("sends nothing until the owner approves, then sends their words once", async () => {
    await overdue();
    const id = await draft();
    await deliverDue(shop.id, now);
    expect(outbox.sent).toHaveLength(0);

    await Promise.all([1, 2, 3].map(() => approveMessage(owner(), id, "My own words.", now)));
    await Promise.all([1, 2, 3].map(() => deliverDue(shop.id, now)));
    await deliverDue(shop.id, later(30));
    expect(outbox.sent).toHaveLength(1);
    expect(outbox.sent[0]).toMatchObject({ to: "client@example.com", body: expect.stringMatching(/^My own words\./) });
    expect(outbox.sent[0]?.body).toContain("/unsubscribe/");
    expect((await messages())[0]).toMatchObject({ status: "sent", approved_by: shop.owner, sent_at: now });
    expect(await latestMessage(owner(), shop.client)).toMatchObject({ delivery: "sent", won: false });
  });

  it.each([
    ["opts out", () => consent(shop.client, false)],
    ["books", () => addBooking()],
    ["comes in", () => visited(shop.client, 0)],
  ] as const)("doesn't send if the client %s after it was approved", async (_, change) => {
    await overdue();
    const id = await draft();
    await approveMessage(owner(), id, TEXT, now);
    await change();
    await deliverDue(shop.id, now);
    expect(outbox.sent.filter((message) => message.body.startsWith(TEXT))).toHaveLength(0);
    expect((await messages())[0]).toMatchObject({ status: "failed", sent_at: null });
  });

  it("refuses approval once the client has opted out", async () => {
    await overdue();
    const id = await draft();
    await consent(shop.client, false);
    expect(await approveMessage(owner(), id, TEXT, now)).toEqual({ ok: false, error: "not_allowed" });
    expect((await messages())[0]).toMatchObject({ status: "draft" });
  });

  it("waits for an opt-out that is being saved at the same moment", async () => {
    await overdue();
    const id = await draft();
    await approveMessage(owner(), id, TEXT, now);
    let sending = Promise.resolve(0);
    await admin.begin(async (tx) => {
      await tx`select 1 from app.clients where id = ${shop.client} for update`;
      sending = deliverDue(shop.id, now);
      sending.catch(() => {});
      await someoneIsWaiting();
      await tx`insert into app.consent_records ${tx({
        shop_id: shop.id, client_id: shop.client, purpose: "marketing_email", granted: false, wording: "Test", source: "test",
      })}`;
    });
    await sending;
    expect(outbox.sent).toHaveLength(0);
  });

  it("tries again after a failure, unless they have opted out meanwhile", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await overdue();
    const id = await draft();
    await approveMessage(owner(), id, TEXT, now);
    outbox.broken = true;
    await deliverDue(shop.id, now);
    outbox.broken = false;
    await deliverDue(shop.id, later(2));
    expect(outbox.sent).toHaveLength(1);

    const again = await send(later(40 * DAY));
    outbox.sent.length = 0;
    await admin`update app.outbound_messages set status = 'queued', send_after = ${later(40 * DAY)} where winback_message_id = ${again.id}`;
    await consent(shop.client, false);
    await deliverDue(shop.id, later(40 * DAY));
    expect(outbox.sent).toHaveLength(0);
  });

  it("allows one message every 30 days, and the database agrees", async () => {
    await overdue();
    await send();
    expect(await listOverdue(owner(), later(29 * DAY))).toEqual([]);
    expect(await saveDraft(owner(), shop.client, { text: TEXT, by: "ai" }, later(29 * DAY))).toMatchObject({ ok: false });
    const error = await failure(() => admin`insert into app.winback_messages ${admin({
      shop_id: shop.id, client_id: shop.client, draft: TEXT, final_text: TEXT, status: "sent",
      approved_at: later(29 * DAY), sent_at: later(29 * DAY),
    })}`);
    expect(error?.code).toBe(OVERLAP);
    await send(later(31 * DAY));
    expect(outbox.sent).toHaveLength(2);
  });
});

describe("opting out", () => {
  it("changes nothing when the link is opened, and works from the next moment when pressed", async () => {
    await overdue();
    const { stop } = await send();
    expect(await findUnsubscribe(stop)).toMatchObject({ on: true });
    expect(await findUnsubscribe(stop)).toMatchObject({ on: true });
    expect(await unsubscribe(stop)).toEqual({ ok: true });
    expect(await findUnsubscribe(stop)).toMatchObject({ on: false });
    expect(await listOverdue(owner(), later(31 * DAY))).toMatchObject([{ blocked: "no_consent" }]);
  });

  it("works from the button email apps show, which gives nothing away", async () => {
    await overdue();
    const { stop } = await send();
    const address = new URL(outbox.sent[0]?.unsubscribeUrl ?? "");
    expect(address.pathname).toBe(`/api/unsubscribe/${stop}`);
    const { GET, POST } = await import("@/app/api/unsubscribe/[token]/route");
    const press = (token: string) => ({ params: Promise.resolve({ token }) });
    // Opening the address only leads to the page with a button.
    const opened = await GET(new Request(address), press(stop));
    expect([opened.status, opened.headers.get("location")]).toEqual([307, `/unsubscribe/${stop}`]);
    expect(await findUnsubscribe(stop)).toMatchObject({ on: true });
    for (const token of ["x".repeat(43), stop]) {
      const response = await POST(new Request(address, { method: "POST" }), press(token));
      expect([response.status, await response.text()]).toEqual([200, ""]);
    }
    expect(await findUnsubscribe(stop)).toMatchObject({ on: false });
  });

  it("refuses a made-up link, and a booking link used as one", async () => {
    await overdue();
    const { invite } = await send();
    for (const token of ["x".repeat(43), invite]) {
      expect(await findUnsubscribe(token)).toBeNull();
      expect(await unsubscribe(token)).toEqual({ ok: false, error: "not_found" });
    }
  });

  it("lets the owner turn offers off for a client who asks", async () => {
    await overdue();
    expect(await optOutForClient(owner(), shop.client)).toEqual({ ok: true });
    expect(await listOverdue(owner(), now)).toMatchObject([{ blocked: "no_consent" }]);
  });
});

describe("crediting a win-back", () => {
  async function book(time: string, invite: string | null, extra: Partial<OnlineBooking & { whatsapp?: undefined }> = {}, when = later(60)) {
    const result = await bookOnline(shop.id, {
      serviceId: shop.service, barberId: shop.barbers[0], startsAt: at(time), shownPence: 2200, name: "Test Client",
      email: "client@example.com", marketingWording: null, formKey: randomUUID(), address: randomUUID(), invite, ...extra,
    }, when);
    expect(result.ok).toBe(true);
    const [row] = await admin`select * from app.bookings where shop_id = ${shop.id} order by created_at desc limit 1`;
    return row!;
  }

  it("credits that client's booking, once", async () => {
    await overdue();
    const { id, invite } = await send();
    const first = await book("10:00", invite);
    expect(first).toMatchObject({ credited_to: "winback", winback_message_id: id, source: "form" });
    expect(await latestMessage(owner(), shop.client)).toMatchObject({ won: true });
    expect(await book("11:00", invite)).toMatchObject({ credited_to: null, winback_message_id: null });
    // Cancelling takes the credit away, so booking again earns it back.
    await admin`update app.bookings set status = 'cancelled', cancelled_at = now() where id = ${first.id}`;
    expect(await book("12:00", invite)).toMatchObject({ credited_to: "winback" });
  });

  it("credits nothing to a friend, a made-up link, no link, or one used too late", async () => {
    await overdue();
    const { invite } = await send();
    expect(await book("10:00", invite, { email: "friend@example.com" })).toMatchObject({ credited_to: null });
    expect(await book("10:30", "x".repeat(43))).toMatchObject({ credited_to: null });
    expect(await book("11:00", null)).toMatchObject({ credited_to: null });
    await admin`update app.winback_messages set sent_at = ${later(-31 * DAY)} where shop_id = ${shop.id}`;
    expect(await book("11:30", invite)).toMatchObject({ credited_to: null });
  });

  it("credits nothing in another shop", async () => {
    await overdue();
    const { invite } = await send();
    const mine = shop;
    shop = await createOpenShop();
    try {
      expect(await book("10:00", invite)).toMatchObject({ credited_to: null });
    } finally {
      await shop.remove();
      shop = mine;
    }
  });
});

describe("the month's results", () => {
  it("adds up only this shop's traced bookings and costs, by London month", async () => {
    await overdue();
    const { id } = await send();
    const [chat] = await admin`insert into app.conversations ${admin({ shop_id: shop.id, session_token_hash: randomUUID() })} returning id`;
    const ai = { credited_to: "ai", conversation_id: chat!.id, source: "ai" };
    const july = (starts: string, ends: string) => ({ starts_at: new Date(starts), ends_at: new Date(ends) });
    // 00:15 on 1 July in London is still June in UTC.
    await addBooking({ ...ai, status: "completed", ...july("2031-06-30T23:15:00Z", "2031-06-30T23:45:00Z") });
    await addBooking({ ...ai, status: "completed", ...july("2031-06-30T22:15:00Z", "2031-06-30T22:45:00Z") });
    await addBooking({ ...ai, status: "no_show", ...july("2031-07-02T10:00:00Z", "2031-07-02T10:30:00Z") });
    await addBooking({ status: "completed", ...july("2031-07-03T10:00:00Z", "2031-07-03T10:30:00Z") });
    await addBooking({ credited_to: "winback", winback_message_id: id, price_pence: 3000, ...july("2031-07-30T10:00:00Z", "2031-07-30T10:30:00Z") });
    const inJuly = new Date("2031-07-10T12:00:00Z");
    await admin`insert into app.usage_records ${admin([
      { shop_id: shop.id, kind: "ai", cost_micros: 1_500_000, currency: "USD", created_at: inJuly },
      { shop_id: shop.id, kind: "whatsapp", cost_micros: 40_000, currency: "GBP", created_at: inJuly },
    ])}`;
    const { results, costs } = await getMonthReport(owner(), "2031-07", inJuly);
    expect(results.ai).toMatchObject({ completed: 1, completed_pence: 2200, lost: 1, upcoming: 0 });
    expect(results.winback).toMatchObject({ completed: 0, upcoming: 1, upcoming_pence: 3000 });
    expect(results.waitlist.bookings).toEqual([]);
    expect(costs).toEqual({ ai_micros: 1_500_000, ai_cap_pence: 3000, emails: 0, whatsapp: 1, whatsapp_cap_pence: 2000, messaging: [{ currency: "GBP", micros: 40_000 }] });
    expect((await getMonthReport(owner(), "2031-03", now)).costs.emails).toBe(1);

    const other = await createShop();
    const theirs = await getMonthReport({ user_id: other.owner, shop_id: shop.id }, "2031-07", inJuly);
    expect(theirs.results.ai.bookings).toEqual([]);
    expect(theirs.costs).toMatchObject({ ai_micros: 0, emails: 0, messaging: [] });
    await other.remove();
  });
});

describe("who may use it", () => {
  it("does nothing for a barber or another shop's owner", async () => {
    const other = await createShop();
    await overdue();
    const id = await draft();
    const before = JSON.stringify([await messages(), await admin`select * from app.consent_records where shop_id = ${shop.id}`]);
    for (const user_id of [shop.barberUsers[0], other.owner]) {
      const intruder = { user_id, shop_id: shop.id };
      expect(await listOverdue(intruder, now)).toEqual([]);
      expect(await factsForDraft(intruder, shop.client, now)).toBeNull();
      expect(await latestMessage(intruder, shop.client)).toBeNull();
      expect(await approveMessage(intruder, id, "Mine now", now)).toMatchObject({ ok: false });
      expect(await dismissClient(intruder, shop.client, now)).toMatchObject({ ok: false });
      expect(await optOutForClient(intruder, shop.client)).toMatchObject({ ok: false });
      await expect(updateClientRules(intruder, { cancel_cutoff_minutes: 0, overdue_multiplier: 1 })).rejects.toThrow();
    }
    // An owner using their own rights on someone else's client.
    const theirs = { user_id: other.owner, shop_id: other.id };
    expect(await approveMessage(theirs, id, "Mine now", now)).toMatchObject({ ok: false });
    expect(await dismissClient(theirs, shop.client, now)).toMatchObject({ ok: false });
    expect(JSON.stringify([await messages(), await admin`select * from app.consent_records where shop_id = ${shop.id}`])).toBe(before);
    await other.remove();
  });
});
