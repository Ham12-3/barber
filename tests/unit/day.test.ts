import { describe, expect, it } from "vitest";
import { bookingForm } from "@/app/s/[shopSlug]/book/forms";
import { phoneForm, walkInForm } from "@/app/(staff)/bookings/forms";
import { readDay } from "@/core/day";
import { formatDuration } from "@/core/time";
import { datePages, slotHref, slotQuery } from "@/core/slot-query";

const at = (time: string) => new Date(`2026-12-24T${time}:00Z`);
const entry = (name: string, from: string, to: string, status = "confirmed") =>
  ({ name, starts_at: at(from), ends_at: at(to), status });

describe("a barber's day", () => {
  const day = [
    entry("done", "09:00", "09:30", "completed"), entry("forgotten", "09:30", "10:00"),
    entry("in the chair", "10:00", "10:30"), entry("missed", "10:30", "11:00", "no_show"), entry("later", "11:00", "11:30"),
  ];
  it("finds who is in the chair, who is next and who was never marked", () => {
    const { current, next, unmarked } = readDay(day, at("10:15"));
    expect([current?.name, next?.name]).toEqual(["in the chair", "later"]);
    expect(unmarked.map((item) => item.name)).toEqual(["forgotten"]);
  });
  it("changes over exactly on time", () => {
    expect(readDay(day, at("10:00")).current?.name).toBe("in the chair");
    expect(readDay(day, at("10:30")).current).toBeNull();
    expect(readDay([], at("10:00"))).toEqual({ current: null, next: null, unmarked: [] });
  });
});

it("shows a walk-in's full length when it starts part way through a minute", () => {
  expect(formatDuration(new Date("2026-12-24T10:00:40.5Z"), at("10:30"))).toBe("30 min");
  expect(formatDuration(at("10:00"), at("10:45"))).toBe("45 min");
});

describe("what a booking page's address may say", () => {
  const id = "3f0c1f0e-6f0a-4b52-9d0e-0a1b2c3d4e5f";
  it("ignores nonsense", () => {
    expect(slotQuery.parse({ service: "x", barber: ["a", "b"], at: "soon", from: "2026-13-01", shop: "other" })).toEqual({});
  });
  it("reads back what it wrote", () => {
    const query = { service: id, at: "2026-12-24T10:00:00.000Z", with: id };
    const url = new URL(slotHref("/book", query), "http://localhost");
    expect(slotQuery.parse(Object.fromEntries(url.searchParams))).toEqual(query);
  });
  it("never goes earlier than today", () => {
    const pages = (from?: string) => datePages("/book", { from }, at("10:00"));
    expect(pages()).toEqual({ from: "2026-12-24", earlier: undefined, later: "/book?from=2027-01-07" });
    expect(pages("2020-01-01").from).toBe("2026-12-24");
    expect(pages("2026-12-30").earlier).toBe("/book?from=2026-12-24");
  });
});

describe("booking forms", () => {
  const id = "3f0c1f0e-6f0a-4b52-9d0e-0a1b2c3d4e5f";
  const online = { service: id, barber: id, key: id, at: "2026-12-24T10:00:00.000Z", pence: "2200", name: " Alex ", email: " Alex@Example.com " };
  it("tidies the name and email, and leaves marketing off", () => {
    expect(bookingForm.parse(online)).toMatchObject({ name: "Alex", email: "alex@example.com", marketing: false, pence: 2200 });
  });
  it.each([{ name: "  " }, { email: "alex" }, { at: "tomorrow" }, { pence: "-1" }, { pence: "1.5" }, { key: "" }, { name: "x".repeat(121) }])(
    "refuses %o", (change) => { expect(bookingForm.safeParse({ ...online, ...change }).success).toBe(false); },
  );
  it("lets staff leave out an email, and a walk-in leave out a name", () => {
    expect(phoneForm.parse({ ...online, email: "" }).email).toBeNull();
    expect(phoneForm.safeParse({ ...online, email: "nope" }).success).toBe(false);
    expect(walkInForm.parse({ service: id, barber: id, name: "" }).name).toBe("Walk-in");
  });
});
