import { describe, expect, it } from "vitest";
import { formatPence, parsePounds, poundsInput } from "@/core/money";
import { formatDate, formatDuration, formatTime } from "@/core/time";

describe("money", () => {
  it.each([[2200, "£22"], [2250, "£22.50"], [5, "£0.05"], [0, "£0"], [123456, "£1,234.56"]])(
    "shows %i pence as %s", (pence, text) => expect(formatPence(pence)).toBe(text),
  );
  it("refuses part of a penny", () => expect(() => formatPence(10.5)).toThrow(RangeError));
});

describe("prices typed by an owner", () => {
  it.each([["22", 2200], ["22.5", 2250], ["£22.50", 2250], [" 0.05 ", 5], ["0", 0], ["19.99", 1999]])(
    "reads %s as %i pence", (text, pence) => expect(parsePounds(text)).toBe(pence),
  );
  it.each(["", "-5", "22.505", "1e3", "abc", "22,50", "£"])("refuses %j", (text) => {
    expect(parsePounds(text)).toBeNull();
  });
  it("shows the same price again for editing", () => expect(parsePounds(poundsInput(1999))).toBe(1999));
});

describe("times in London", () => {
  it("handles the clocks going forward on 28 March 2027", () => {
    expect(formatTime(new Date("2027-03-28T00:59:00Z"))).toBe("00:59");
    expect(formatTime(new Date("2027-03-28T01:00:00Z"))).toBe("02:00");
  });
  it("handles the clocks going back on 31 October 2027", () => {
    expect(formatTime(new Date("2027-10-31T00:30:00Z"))).toBe("01:30");
    expect(formatTime(new Date("2027-10-31T01:30:00Z"))).toBe("01:30");
    expect(formatTime(new Date("2027-10-31T02:00:00Z"))).toBe("02:00");
  });
  it("uses the London date, not the UTC date", () => {
    expect(formatDate(new Date("2027-06-30T23:30:00Z"))).toBe("Thursday 1 July");
  });
  it("measures real minutes across a clock change", () => {
    expect(formatDuration(new Date("2027-03-28T00:45:00Z"), new Date("2027-03-28T01:15:00Z"))).toBe("30 min");
  });
});
