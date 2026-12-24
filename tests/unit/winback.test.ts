import { describe, expect, it } from "vitest";
import { winbackEmail } from "@/core/emails";
import { formatMicros } from "@/core/money";
import { tally, type CreditedBooking } from "@/core/results";
import { addDays, addMonths, formatMonth, londonMonth, monthStart } from "@/core/time";
import { checkDraft, judge, plainDraft, type Regular } from "@/core/winback";

const start = "2026-09-01";
/** Visits this many days after the first. */
const visits = (...days: number[]) => days.map((day) => addDays(start, day));
const regular = (extra: Partial<Regular> = {}): Regular => ({
  visits: visits(0, 20, 40), booked: false, has_email: true, consent: true, messaged: false, dismissed: false, ...extra,
});
const on = (day: number, extra: Partial<Regular> = {}, multiplier = 1.5) => judge(regular(extra), addDays(start, day), multiplier);

describe("who is overdue", () => {
  it("flags a client at exactly 1.5 times their usual gap, and not a day before", () => {
    expect(on(69)).toMatchObject({ gapDays: 20, daysSince: 29, overdue: false, blocked: "not_overdue" });
    expect(on(70)).toMatchObject({ gapDays: 20, daysSince: 30, overdue: true, blocked: null });
  });

  it("uses the owner's own setting", () => {
    expect(on(79, {}, 2).overdue).toBe(false);
    expect(on(80, {}, 2).overdue).toBe(true);
  });

  it("needs three visits", () => {
    expect(on(400, { visits: visits(0, 20) })).toMatchObject({ overdue: false, blocked: "few_visits", gapDays: null });
    expect(on(400, { visits: [] })).toMatchObject({ overdue: false, blocked: "few_visits", daysSince: null });
  });

  it("isn't thrown by one long holiday", () => {
    expect(on(200, { visits: visits(0, 20, 120, 140) }).gapDays).toBe(20);
    expect(on(200, { visits: visits(0, 10, 40) }).gapDays).toBe(20);
  });

  it("counts whole days across both clock changes", () => {
    expect(judge(regular({ visits: ["2026-10-04", "2026-10-18", "2026-11-01"] }), "2026-11-22", 1.5)).toMatchObject({ gapDays: 14, daysSince: 21, overdue: true });
    expect(judge(regular({ visits: ["2026-03-08", "2026-03-22", "2026-04-05"] }), "2026-04-26", 1.5)).toMatchObject({ gapDays: 14, daysSince: 21, overdue: true });
  });

  it("never flags someone with a booking", () => {
    expect(on(100, { booked: true })).toMatchObject({ overdue: false, blocked: "booked" });
  });

  it.each([
    ["messaged", { messaged: true }], ["dismissed", { dismissed: true }],
    ["no_email", { has_email: false, consent: false }], ["no_consent", { consent: false }],
  ] as const)("blocks a message when %s", (blocked, extra) => {
    expect(on(100, extra)).toMatchObject({ overdue: true, blocked });
  });
});

describe("drafts", () => {
  it("keeps a plain, friendly message", () => {
    const text = "Hi there,\n\nIt's been a while, and Marcus would love to see you. Feel free to pop back whenever you're ready.";
    expect(checkDraft(`  ${text}\n`)).toBe(text);
    expect(checkDraft(plainDraft("Marcus"))).not.toBeNull();
    expect(checkDraft(plainDraft(null))).not.toBeNull();
  });

  it.each([
    "Hi there, come back this week for a free haircut on us.",
    "Hi there, we have a discount waiting for you this month.",
    "Hi there, your next cut is only £10 if you book now.",
    "Hi there, we have a slot at 3pm on Friday just for you.",
    "Hi there, book now at https://example.com to see us again.",
    "Hi there, it's been a while. **Book now** to see Marcus.",
    "Hi there, here is a special offer for our regulars only.",
    "Hi", "Hi there. ".repeat(60),
  ])("throws away one that makes something up or won't do: %s", (text) => {
    expect(checkDraft(text)).toBeNull();
  });

  it("always sends the shop's details, a booking link and a way to stop", () => {
    const { subject, body } = winbackEmail({
      shop: { name: "Test Shop", address: "1 Test Road" }, text: "Hello again.", link: "https://a.test/book", stopLink: "https://a.test/stop",
    });
    expect(subject).toContain("Test Shop");
    for (const part of ["Hello again.", "https://a.test/book", "1 Test Road", "https://a.test/stop"]) expect(body).toContain(part);
  });
});

describe("results", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  const booking = (extra: Partial<CreditedBooking>): CreditedBooking => ({
    id: "x", credited_to: "ai", status: "completed", starts_at: new Date("2026-12-10T10:00:00Z"),
    ends_at: new Date("2026-12-10T10:30:00Z"), price_pence: 2200, name_on_booking: "A", service: "Cut", barber: "B", ...extra,
  });

  it("counts only finished visits as earned", () => {
    const later = { starts_at: new Date("2026-12-20T10:00:00Z"), ends_at: new Date("2026-12-20T10:30:00Z") };
    const { ai, waitlist, winback } = tally([
      booking({}), booking({ price_pence: 1250 }), booking({ status: "no_show" }), booking({ status: "cancelled" }),
      booking({ status: "confirmed" }), booking({ status: "confirmed", ...later }), booking({ credited_to: "waitlist" }),
    ], now);
    expect(ai).toMatchObject({ completed: 2, completed_pence: 3450, upcoming: 1, upcoming_pence: 2200, unmarked: 1, lost: 2 });
    expect(waitlist).toMatchObject({ completed: 1, completed_pence: 2200 });
    expect(winback).toMatchObject({ completed: 0, completed_pence: 0, bookings: [] });
  });

  it("rounds costs up, and only on screen", () => {
    expect(formatMicros(0, "USD")).toBe("$0.00");
    expect(formatMicros(1, "USD")).toBe("$0.01");
    expect(formatMicros(1_234_000, "GBP")).toBe("£1.24");
  });

  it("starts months at midnight on the shop's clock", () => {
    expect(monthStart("2026-12").toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(monthStart("2026-07").toISOString()).toBe("2026-06-30T23:00:00.000Z");
    expect(londonMonth(new Date("2026-06-30T23:30:00Z"))).toBe("2026-07");
    expect([addMonths("2026-12", 1), addMonths("2026-01", -1)]).toEqual(["2027-01", "2025-12"]);
    expect(formatMonth("2026-12")).toBe("December 2026");
  });
});
