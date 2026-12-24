import { describe, expect, it } from "vitest";
import { freeStarts, shareBetweenBarbers, type Slot } from "@/core/availability";
import { hoursProblem, isWithinHours, type DayHours } from "@/core/hours";
import { formatTime, minutesOf } from "@/core/time";

const span = (start: string, end: string) => ({ start: minutesOf(start), end: minutesOf(end) });
const everyDay = (open: string, close: string, ...breaks: [string, string][]): DayHours[] =>
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday, work: [span(open, close)], breaks: breaks.map(([from, to]) => span(from, to)),
  }));

const TUESDAY = "2027-01-12"; // winter, so the shop's clock matches UTC
const utc = (time: string, date = TUESDAY) => new Date(`${date}T${time}:00Z`);
const past = new Date(0);

function times(options: Partial<Parameters<typeof freeStarts>[0]>) {
  return freeStarts({
    date: TUESDAY, week: everyDay("09:00", "11:00"), busy: [], durationMinutes: 30, notBefore: past, ...options,
  }).map(formatTime);
}

describe("free times", () => {
  it("fits the whole service in before closing", () => {
    expect(times({})).toEqual(["09:00", "09:15", "09:30", "09:45", "10:00", "10:15", "10:30"]);
    expect(times({ durationMinutes: 45 }).at(-1)).toBe("10:15");
    expect(times({ durationMinutes: 120 })).toEqual(["09:00"]);
    expect(times({ durationMinutes: 121 })).toEqual([]);
  });

  it("never runs into a break, but may touch it", () => {
    expect(times({ week: everyDay("09:00", "11:00", ["09:45", "10:15"]) })).toEqual([
      "09:00", "09:15", "10:15", "10:30",
    ]);
  });

  it("works around bookings, touching either side", () => {
    const busy = [{ starts_at: utc("09:30"), ends_at: utc("10:00") }];
    expect(times({ busy })).toEqual(["09:00", "10:00", "10:15", "10:30"]);
  });

  it("uses the next step after a booking that ends off the grid", () => {
    const busy = [{ starts_at: utc("09:00"), ends_at: utc("09:20") }];
    expect(times({ busy })[0]).toBe("09:30");
  });

  it("offers nothing on a day off or during time off", () => {
    expect(times({ week: everyDay("09:00", "11:00").filter((day) => day.weekday !== 2) })).toEqual([]);
    const holiday = [{ starts_at: utc("00:00", "2027-01-10"), ends_at: utc("00:00", "2027-01-14") }];
    expect(times({ busy: holiday })).toEqual([]);
  });

  it("offers nothing earlier than the notice the shop needs", () => {
    expect(times({ notBefore: utc("10:01") })).toEqual(["10:15", "10:30"]);
    expect(times({ notBefore: utc("10:15") })).toEqual(["10:15", "10:30"]);
  });

  it("handles two shifts in one day", () => {
    const week = [{ weekday: 2, work: [span("09:00", "09:30"), span("17:00", "17:30")], breaks: [] }];
    expect(times({ week })).toEqual(["09:00", "17:00"]);
  });
});

describe("clock changes", () => {
  it("keeps opening at 09:00 on the shop's clock on both sides", () => {
    const first = (date: string) =>
      freeStarts({ date, week: everyDay("09:00", "10:00"), busy: [], durationMinutes: 60, notBefore: past });
    expect(first("2027-03-27")).toEqual([utc("09:00", "2027-03-27")]);
    expect(first("2027-03-28")).toEqual([utc("08:00", "2027-03-28")]);
    expect(first("2027-10-30")).toEqual([utc("08:00", "2027-10-30")]);
    expect(first("2027-10-31")).toEqual([utc("09:00", "2027-10-31")]);
  });

  it("counts real time through the missing and the repeated hour", () => {
    const night = (date: string) =>
      freeStarts({ date, week: everyDay("00:00", "03:00"), busy: [], durationMinutes: 60, notBefore: past });
    const spring = night("2027-03-28"); // 2 real hours
    expect(spring).toHaveLength(5);
    expect(spring.map(formatTime)).not.toContain("01:15");
    expect(night("2027-10-31")).toHaveLength(13); // 4 real hours
  });

  it("blocks a break at the right moment on the day the clocks change", () => {
    const starts = freeStarts({
      date: "2027-03-28", week: everyDay("12:00", "14:00", ["13:00", "13:30"]),
      busy: [], durationMinutes: 30, notBefore: past,
    });
    expect(starts.map(formatTime)).toEqual(["12:00", "12:15", "12:30", "13:30"]);
  });
});

describe("any barber", () => {
  const slot = (barber_id: string, time: string): Slot => ({
    barber_id, barber_name: barber_id, starts_at: utc(time), ends_at: utc("23:00"), price_pence: 2200,
  });
  const pick = (slots: Slot[], counts: [string, number][]) =>
    shareBetweenBarbers(slots, new Map(counts), ["a", "b"]).map((item) => `${formatTime(item.starts_at)} ${item.barber_id}`);

  it("picks whoever has the fewest bookings, then the shop's order", () => {
    const both = [slot("b", "09:00"), slot("a", "09:00")];
    expect(pick(both, [["a", 3], ["b", 1]])).toEqual(["09:00 b"]);
    expect(pick(both, [["a", 1], ["b", 1]])).toEqual(["09:00 a"]);
    expect(pick(both, [["b", 1]])).toEqual(["09:00 a"]);
  });

  it("keeps times only one barber can do, in order", () => {
    expect(pick([slot("a", "10:00"), slot("b", "09:15")], [["a", 9]])).toEqual(["09:15 b", "10:00 a"]);
  });
});

describe("working hours", () => {
  const day = (work: [string, string], ...breaks: [string, string][]): DayHours => ({
    weekday: 1, work: [span(...work)], breaks: breaks.map((item) => span(...item)),
  });

  it("explains hours that make no sense", () => {
    expect(hoursProblem(day(["09:00", "17:00"], ["13:00", "13:30"]))).toBeNull();
    expect(hoursProblem(day(["17:00", "09:00"]))).toBe("Monday: the finish must be after the start.");
    expect(hoursProblem(day(["09:00", "17:00"], ["13:30", "13:00"]))).toBe("Monday: the break must end after it starts.");
    expect(hoursProblem(day(["09:00", "17:00"], ["16:30", "17:30"]))).toBe("Monday: the break must be inside working hours.");
  });

  it("knows whether a booking fits", () => {
    const week = everyDay("09:00", "17:00", ["13:00", "13:30"]);
    const fits = (from: string, to: string) => isWithinHours(utc(from), utc(to), week);
    expect(fits("09:00", "09:30")).toBe(true);
    expect(fits("16:30", "17:00")).toBe(true);
    expect(fits("12:30", "13:00")).toBe(true);
    expect(fits("16:45", "17:15")).toBe(false);
    expect(fits("08:45", "09:15")).toBe(false);
    expect(fits("12:45", "13:15")).toBe(false);
    expect(isWithinHours(utc("09:00"), utc("09:30"), [])).toBe(false);
  });
});
