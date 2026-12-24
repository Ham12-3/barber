import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendMessage } from "@/ai/chat";
import { GET } from "@/app/api/jobs/tick/route";
import { pool } from "@/db/connection";
import { env } from "@/env";
import { findBookingByLink } from "@/services/booking-links";
import { bookOnline } from "@/services/bookings";
import { catchUp, runJobs } from "@/services/jobs";
import { advanceOffers, claimOffer, declineOffer, findOffer } from "@/services/offers";
import { markBooking, moveBooking } from "@/services/staff-bookings";
import { addTimeOff } from "@/services/time-off";
import {
  findWaitlistEntry, joinWaitlist, leaveWaitlist, listWaitlist, removeFromWaitlist, type JoinWaitlist,
} from "@/services/waitlist";
import { browser, call, createOpenShop, later, now, outbox, say, scripted } from "./chat-helpers";
import { admin, at, bookingRow, someoneIsWaiting, type TestShop } from "./fixtures";

vi.mock("@/messaging", async () => (await import("./chat-helpers")).fakeMessaging);

// The job visits every shop. Here it must only touch this test's own, never the
// sample data someone is trying the app with.
const visited = vi.hoisted(() => ({ shops: [] as string[] }));
vi.mock("@/db/context", async (original) => ({
  ...(await original<typeof import("@/db/context")>()), listShopIds: async () => visited.shops,
}));

let shop: TestShop;
beforeEach(async () => {
  shop = await createOpenShop();
  visited.shops = [shop.id];
  outbox.sent.length = 0;
  outbox.broken = false;
});
afterEach(() => shop.remove());
afterAll(async () => { await Promise.all([admin.end(), pool().end()]); });

const everyDay = [1, 2, 3, 4, 5, 6, 7];
const wants = (extra: Partial<JoinWaitlist["wanted"]> = {}) =>
  ({ weekdays: everyDay, earliest: 540, latest: 1020, from: "2031-03-03", to: "2031-03-14", ...extra });
const request = (who: string, extra: Partial<JoinWaitlist & { whatsapp?: undefined }> = {}): JoinWaitlist => ({
  serviceId: shop.service, barberId: null, wanted: wants(), name: `Name ${who}`, email: `${who}@example.com`,
  address: randomUUID(), ...extra,
});
let joins = 0;
/** Each joins a second after the last, so the order is certain. */
async function join(who: string, extra?: Partial<JoinWaitlist & { whatsapp?: undefined }>) {
  expect(await joinWaitlist(shop.id, request(who, extra), new Date(now.getTime() - 3_600_000 + (joins += 1) * 1000))).toEqual({ ok: true });
}
const entries = () => admin`select * from app.waitlist_entries where shop_id = ${shop.id} order by created_at`;
const offers = () => admin`
  select o.*, c.email from app.slot_offers o join app.waitlist_entries e on e.id = o.waitlist_entry_id
  join app.clients c on c.id = e.client_id where o.shop_id = ${shop.id} order by o.created_at, o.round`;
const bookings = () => admin`select * from app.bookings where shop_id = ${shop.id} and status = 'confirmed' order by starts_at`;
const staff = () => ({ user_id: shop.owner, shop_id: shop.id, role: "owner", barber_id: null }) as Parameters<typeof markBooking>[0];

/** A booking by the shop's first client, cancelled again: this is what frees a slot. */
async function free(start = "10:00", end = "10:30", extra: Record<string, unknown> = {}) {
  const id = randomUUID();
  await admin`insert into app.bookings ${admin(bookingRow(shop, start, end, { id, ...extra }))}`;
  expect(await markBooking(staff(), id, "cancelled", now)).toMatchObject({ ok: true });
  return id;
}
const run = (when = now) => advanceOffers(shop.id, when);
/** The link in the newest offer to this person. */
async function offerLink(who: string, when = now) {
  await catchUp(shop.id, when);
  const email = outbox.sent.findLast((message) => message.to === `${who}@example.com` && message.subject.startsWith("A time has opened"));
  const link = /\/offer\/([\w-]{43})/.exec(email?.body ?? "")?.[1];
  if (!link) throw new Error(`No offer was sent to ${who}`);
  return link;
}

describe("joining the waitlist", () => {
  it("saves what they want and emails a way to leave", async () => {
    await join("alex", { barberId: shop.barbers[0], wanted: wants({ weekdays: [2] }) });
    expect(await entries()).toMatchObject([{ status: "waiting", weekdays: [2], barber_id: shop.barbers[0], name: "Name alex" }]);
    await catchUp(shop.id, now);
    expect(outbox.sent).toMatchObject([{ to: "alex@example.com" }]);
    // Typed by a stranger, perhaps, so it is not repeated to the address.
    expect(outbox.sent[0]?.body).not.toContain("Name alex");
    const link = /\/waiting\/([\w-]{43})/.exec(outbox.sent[0]?.body ?? "")?.[1] ?? "";
    expect(await findWaitlistEntry(link)).toMatchObject({ waiting: true, service: "Haircut", barber: "Barber 1" });
    expect((await entries())[0]?.status).toBe("waiting");
    expect(await leaveWaitlist(link)).toMatchObject({ ok: true });
    expect((await entries())[0]?.status).toBe("left");
    expect(await leaveWaitlist("x".repeat(43))).toEqual({ ok: false, error: "not_found" });
  });

  it("joins once when the button is pressed twice", async () => {
    // Someone new, then someone the shop already knows.
    for (const who of ["alex", "client"]) {
      await Promise.all(Array.from({ length: 5 }, () => joinWaitlist(shop.id, request(who), now)));
    }
    expect(await entries()).toHaveLength(2);
  });

  it("treats a known email like any other, and leaves that client's record alone", async () => {
    const before = await admin`select * from app.clients where id = ${shop.client}`;
    const known = await joinWaitlist(shop.id, request("client", { name: "Someone Else" }), now);
    expect(known).toEqual(await joinWaitlist(shop.id, request("stranger"), now));
    expect(await admin`select * from app.clients where id = ${shop.client}`).toEqual(before);
  });

  it("limits each email to 3 places, with the same answer as any refusal", async () => {
    for (const day of [1, 2, 3]) await join("alex", { wanted: wants({ weekdays: [day] }) });
    expect(await joinWaitlist(shop.id, request("alex", { wanted: wants({ weekdays: [4] }) }), now)).toEqual({ ok: false, error: "refused" });
    const address = randomUUID();
    for (let turn = 0; turn < 20; turn += 1) await joinWaitlist(shop.id, request(`p${turn}`, { address }), now);
    expect(await joinWaitlist(shop.id, request("last", { address }), now)).toEqual({ ok: false, error: "refused" });
  });

  it.each([
    ["in the past", { from: "2031-03-02" }], ["the wrong way round", { to: "2031-03-02" }], ["too far ahead", { to: "2032-01-01" }],
    ["without a matching day", { weekdays: [7], to: "2031-03-05" }], ["with no time between", { earliest: 600, latest: 600 }],
  ])("refuses dates %s", async (_, extra) => {
    expect(await joinWaitlist(shop.id, request("alex", { wanted: wants(extra) }), now)).toEqual({ ok: false, error: "bad_dates" });
    expect(await entries()).toHaveLength(0);
  });

  it("refuses another shop's service or barber", async () => {
    const other = await createOpenShop();
    try {
      for (const extra of [{ serviceId: other.service }, { barberId: other.barbers[0] }]) {
        expect(await joinWaitlist(shop.id, request("alex", extra), now)).toEqual({ ok: false, error: "not_offered" });
      }
    } finally {
      await other.remove();
    }
  });

  it("shows the owner who is waiting, and lets them remove someone", async () => {
    await join("alex");
    const [person] = await listWaitlist(staff(), now);
    expect(person).toMatchObject({ name: "Name alex", service: "Haircut", barber: null, offer: null });
    expect(await removeFromWaitlist(staff(), person!.id)).toEqual({ ok: true });
    expect(await listWaitlist(staff(), now)).toEqual([]);
  });

  it("works from the chat, using only what the client said", async () => {
    const { visitor, settled } = browser(shop);
    const { ask } = scripted(
      [call("join_waitlist", {
        service_id: shop.service, barber_id: null, weekdays: ["Tuesday"], earliest_time: "09:00", latest_time: "12:00",
        from_date: "2031-03-03", to_date: "2031-03-14", client_name: "Alex", client_email: "Alex@Example.com ",
      })],
      ([result]) => { expect(result).toMatchObject({ status: expect.stringContaining("not a booking") }); return say("You're on the list."); },
    );
    expect(await sendMessage(ask, visitor, "Put me on the waitlist")).toMatchObject({ ok: true });
    await settled();
    expect(await entries()).toMatchObject([{ status: "waiting", weekdays: [2], earliest_time: "09:00:00" }]);
    expect(await bookings()).toHaveLength(0);
  });
});

describe("offering a freed slot", () => {
  it("goes to the person who has waited longest, and holds the slot", async () => {
    await join("first");
    await join("second");
    await free();
    await run();
    expect(await offers()).toMatchObject([{
      email: "first@example.com", status: "open", round: 1, starts_at: at("10:00"), price_pence: 2200, expires_at: later(15),
    }]);
    // Due from the moment it was made, so the same run sends it.
    expect(await admin`select send_after from app.outbound_messages where shop_id = ${shop.id} and kind = 'slot_offer'`)
      .toEqual([{ send_after: now }]);
    // Nobody else can book it meanwhile.
    const rival = await bookOnline(shop.id, {
      serviceId: shop.service, barberId: shop.barbers[0], startsAt: at("10:00"), shownPence: 2200, name: "Rival",
      email: "rival@example.com", marketingWording: null, formKey: randomUUID(), address: randomUUID(),
    }, now);
    expect(rival).toMatchObject({ ok: false, error: "slot_taken" });
    await run(later(14));
    expect(await offers()).toHaveLength(1);
  });

  it("moves on when an offer runs out, up to three people, then leaves it on sale", async () => {
    for (const who of ["a", "b", "c", "d"]) await join(who);
    await free();
    // The job also runs while each offer is still open.
    for (const minutes of [0, 7, 15, 22, 30, 37, 45, 60]) await run(later(minutes));
    expect((await offers()).map((offer) => [offer.email, offer.status])).toEqual([
      ["a@example.com", "expired"], ["b@example.com", "expired"], ["c@example.com", "expired"],
    ]);
    expect(await admin`select 1 from app.freed_slots where shop_id = ${shop.id} and done_at is null`).toHaveLength(0);
  });

  it("moves on at once when someone says no, and keeps them on the list", async () => {
    await join("a");
    await join("b");
    await free();
    const link = await offerLink("a");
    expect(await declineOffer(link)).toMatchObject({ ok: true });
    await run(later(1));
    expect((await offers()).map((offer) => offer.status)).toEqual(["declined", "open"]);
    expect((await entries()).map((entry) => entry.status)).toEqual(["waiting", "waiting"]);
    expect(await claimOffer(link, later(1))).toEqual({ ok: false, error: "gone" });
  });

  it("makes one offer however many jobs run at once", async () => {
    for (const who of ["a", "b", "c"]) await join(who);
    await free();
    await Promise.all(Array.from({ length: 5 }, () => run()));
    expect(await offers()).toHaveLength(1);
  });

  it("gives nobody two offers at once", async () => {
    await join("a");
    await join("b");
    await free("10:00", "10:30");
    await free("14:00", "14:30");
    await run();
    expect((await offers()).map((offer) => offer.email).sort()).toEqual(["a@example.com", "b@example.com"]);
  });

  it.each<[string, () => Partial<JoinWaitlist & { whatsapp?: undefined }>]>([
    ["the other barber", () => ({ barberId: shop.barbers[1] })], ["another weekday", () => ({ wanted: wants({ weekdays: [3] }) })],
    ["a later time", () => ({ wanted: wants({ earliest: 660 }) })], ["later dates", () => ({ wanted: wants({ from: "2031-03-05" }) })],
  ])("skips someone who wants %s", async (_, extra) => {
    await join("picky", extra());
    await join("easy");
    await free();
    await run();
    expect((await offers()).map((offer) => offer.email)).toEqual(["easy@example.com"]);
  });

  it("skips whoever gave the slot up, and anyone already booked then", async () => {
    await join("client");
    await join("busy");
    const [busy] = await admin`select client_id from app.waitlist_entries where shop_id = ${shop.id} and name = 'Name busy'`;
    await admin`insert into app.bookings ${admin(bookingRow(shop, "10:15", "10:45", { barber_id: shop.barbers[1], client_id: busy?.client_id }))}`;
    await free();
    await run();
    expect(await offers()).toHaveLength(0);
  });

  it("only offers a service that fits the gap", async () => {
    const [long] = await admin`insert into app.services ${admin({
      shop_id: shop.id, name: "Long", duration_minutes: 60, price_pence: 5000,
    })} returning id`;
    await admin`insert into app.barber_services ${admin({ shop_id: shop.id, barber_id: shop.barbers[0], service_id: long!.id })}`;
    await join("long", { serviceId: long!.id });
    await join("short");
    for (const [start, end] of [["09:00", "10:00"], ["10:30", "17:00"]] as const) {
      await admin`insert into app.bookings ${admin(bookingRow(shop, start, end))}`;
    }
    await free();
    await run();
    expect((await offers()).map((offer) => offer.email)).toEqual(["short@example.com"]);
  });

  it("also offers the time left when a booking is moved", async () => {
    await join("a");
    const id = randomUUID();
    await admin`insert into app.bookings ${admin(bookingRow(shop, "10:00", "10:30", { id }))}`;
    await moveBooking(staff(), id, { barberId: shop.barbers[0], startsAt: at("14:00") }, now);
    await run();
    expect(await offers()).toMatchObject([{ email: "a@example.com", starts_at: at("10:00") }]);
  });

  it("waits until 08:00 for a slot freed in the night, if it is still free", async () => {
    await join("a");
    await free("14:00", "14:30");
    await free("15:00", "15:30");
    await run(new Date("2031-03-03T21:00:00Z"));
    expect(await offers()).toHaveLength(0);
    // Someone books one of them overnight.
    await admin`insert into app.bookings ${admin(bookingRow(shop, "14:00", "14:30"))}`;
    await run(at("08:00"));
    expect(await offers()).toMatchObject([{ starts_at: at("15:00"), expires_at: at("08:15") }]);
  });

  it("does not offer a slot less than an hour away", async () => {
    await join("a");
    await free();
    // 10:15 would still be an hour away at 09:15, and uses part of the gap.
    await run(at("09:16"));
    expect(await offers()).toHaveLength(0);
  });

  it("lets go of a held slot when time off is added", async () => {
    await join("a");
    await free();
    const link = await offerLink("a");
    const added = await addTimeOff(staff(), shop.barbers[0], { from: "2031-03-04", to: "2031-03-04", part: null, reason: "" }, now);
    expect(added).toMatchObject({ ok: true });
    expect(await claimOffer(link, later(1))).toEqual({ ok: false, error: "gone" });
  });
});

describe("claiming an offer", () => {
  it("books the slot at the offered price, credited to the waitlist", async () => {
    await join("alex");
    await free();
    const link = await offerLink("alex");
    await admin`update app.services set price_pence = 9900 where shop_id = ${shop.id}`;
    expect(await findOffer(link, now)).toMatchObject({ state: "open", price_pence: 2200 });
    expect(await bookings()).toHaveLength(0); // Opening it took nothing.
    const result = await claimOffer(link, later(5));
    const [offer] = await offers();
    expect(await bookings()).toMatchObject([{
      starts_at: at("10:00"), price_pence: 2200, source: "waitlist", credited_to: "waitlist",
      slot_offer_id: offer?.id, name_on_booking: "Name alex",
    }]);
    expect((await entries())[0]?.status).toBe("fulfilled");
    if (!result.ok) throw new Error(result.error);
    expect(await findBookingByLink(result.bookingToken, now)).toMatchObject({ status: "confirmed", can_change: true });
    // Pressing the button again shows the same booking.
    expect(await claimOffer(link, later(6))).toEqual(result);
    expect(await bookings()).toHaveLength(1);
    expect(await findOffer(link, later(6))).toMatchObject({ state: "claimed" });
    outbox.sent.length = 0;
    await catchUp(shop.id, later(6));
    expect(outbox.sent[0]).toMatchObject({ to: "alex@example.com", subject: expect.stringMatching(/^Booked: /) });
  });

  it("makes one booking from five claims at the same moment", async () => {
    await join("alex");
    await free();
    const link = await offerLink("alex");
    const results = await Promise.all(Array.from({ length: 5 }, () => claimOffer(link, later(1))));
    expect(await bookings()).toHaveLength(1);
    expect(new Set(results.map((result) => JSON.stringify(result))).size).toBe(1);
  });

  it("refuses an expired offer, even though no job has run", async () => {
    await join("alex");
    await free();
    const link = await offerLink("alex");
    expect(await findOffer(link, later(15))).toMatchObject({ state: "gone" });
    expect(await claimOffer(link, later(15))).toEqual({ ok: false, error: "gone" });
    expect(await bookings()).toHaveLength(0);
    expect((await offers())[0]?.status).toBe("open");
  });

  it("refuses an offer that runs out while waiting behind someone else", async () => {
    await join("alex");
    await free();
    const link = await offerLink("alex");
    // The database's own clock says it has gone, whatever time the server passes in.
    await admin`update app.slot_offers set created_at = now() - interval '1 hour', expires_at = now() - interval '1 second' where shop_id = ${shop.id}`;
    expect(await claimOffer(link, new Date(Date.now() - 60_000))).toEqual({ ok: false, error: "gone" });
  });

  it("never lets two people have the slot when a claim meets the expiry job", async () => {
    await join("a");
    await join("b");
    await free();
    const first = await offerLink("a");
    const [claimed] = await Promise.all([claimOffer(first, later(14.99)), run(later(15)), run(later(15))]);
    await run(later(15));
    const open = (await offers()).filter((offer) => offer.status === "open");
    expect((await bookings()).length + open.length).toBe(1);
    expect((await bookings()).length).toBe(claimed.ok ? 1 : 0);
  });

  it("gives the slot to the second person once the first is too late", async () => {
    await join("a");
    await join("b");
    await free();
    const first = await offerLink("a");
    const second = await offerLink("b", later(15));
    const [late, claimed] = await Promise.all([claimOffer(first, later(16)), claimOffer(second, later(16))]);
    expect(late).toEqual({ ok: false, error: "gone" });
    expect(claimed).toMatchObject({ ok: true });
    expect(await bookings()).toMatchObject([{ name_on_booking: "Name b" }]);
  });

  it("does not get stuck when someone leaves the waitlist while claiming", async () => {
    await join("alex");
    await free();
    const link = await offerLink("alex");
    const [entry] = await entries();
    let claiming: ReturnType<typeof claimOffer> | undefined;
    await admin.begin(async (tx) => {
      // The same steps, in the same order, as leaving.
      await tx`update app.waitlist_entries set status = 'left' where id = ${entry!.id}`;
      claiming = claimOffer(link, later(1));
      claiming.catch(() => {});
      await someoneIsWaiting();
      await tx`update app.slot_offers set status = 'declined' where waitlist_entry_id = ${entry!.id} and status = 'open'`;
    });
    expect(await claiming).toEqual({ ok: false, error: "gone" });
    expect(await bookings()).toHaveLength(0);
  });

  it("makes no offer to someone who leaves just as it is being made", async () => {
    await join("alex");
    await free();
    const [entry] = await entries();
    let offering: Promise<void> | undefined;
    await admin.begin(async (tx) => {
      await tx`update app.waitlist_entries set status = 'left' where id = ${entry!.id}`;
      offering = run();
      offering.catch(() => {});
      await Promise.race([someoneIsWaiting(), offering]);
    });
    await offering;
    expect((await offers()).filter((offer) => offer.status === "open")).toHaveLength(0);
  });

  it("refuses a made-up link", async () => {
    expect(await claimOffer("x".repeat(43), now)).toEqual({ ok: false, error: "not_found" });
    expect(await findOffer("x".repeat(43), now)).toBeNull();
  });
});

describe("the scheduled job", () => {
  const tick = (authorization?: string) =>
    GET(new Request("http://localhost/api/jobs/tick", { headers: authorization ? { authorization } : {} }));

  it("refuses anyone without the secret", async () => {
    for (const wrong of [undefined, "", "Bearer ", "Bearer wrong", env.CRON_SECRET]) {
      expect((await tick(wrong)).status).toBe(401);
    }
  });

  it("runs for every shop when Vercel calls it", async () => {
    const { listShopIds } = await vi.importActual<typeof import("@/db/context")>("@/db/context");
    expect(await listShopIds()).toContain(shop.id);
    const reply = await tick(`Bearer ${env.CRON_SECRET}`);
    expect(reply.status).toBe(200);
    expect(await reply.json()).toEqual({ shops: 1, failed: 0 });
  });

  it("carries on to the next shop when one fails, and reports it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await join("alex");
    visited.shops = ["not-a-shop", shop.id];
    expect(await runJobs(now)).toEqual({ shops: 2, failed: 1 });
    expect(outbox.sent).toHaveLength(1);
    vi.restoreAllMocks();
  });

  it("deletes old chats, codes and counters, and closes finished waitlist places", async () => {
    await join("alex", { wanted: wants({ to: "2031-03-04" }) });
    const chat = randomUUID();
    const old = new Date("2030-08-01T12:00:00Z");
    await admin`insert into app.conversations ${admin({ id: chat, shop_id: shop.id, session_token_hash: randomUUID() })}`;
    await admin`insert into app.messages ${admin([old, now].map((created_at) => ({
      shop_id: shop.id, conversation_id: chat, author: "client", content: "Hello", created_at,
    })))}`;
    await admin`insert into app.rate_limits ${admin({ shop_id: shop.id, key_hash: randomUUID(), window_start: old })}`;
    await runJobs(at("23:00"));
    expect(await admin`select created_at from app.messages where shop_id = ${shop.id}`).toEqual([{ created_at: now }]);
    expect(await admin`select 1 from app.rate_limits where shop_id = ${shop.id} and window_start = ${old}`).toHaveLength(0);
    expect((await entries())[0]?.status).toBe("waiting");
    await runJobs(new Date("2031-03-05T00:00:00Z"));
    expect((await entries())[0]?.status).toBe("expired");
    expect(await admin`select 1 from app.conversations where shop_id = ${shop.id}`).toHaveLength(1);
  });

  it("carries on with offers when emails fail", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    outbox.broken = true;
    await join("alex");
    await free();
    await catchUp(shop.id, now);
    expect(await offers()).toHaveLength(1);
    vi.restoreAllMocks();
  });
});
