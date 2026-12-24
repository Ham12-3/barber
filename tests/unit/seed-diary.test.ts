import { describe, expect, it } from "vitest";
import { addDays, minutesOf, weekdayOf } from "@/core/time";
import { buildDiary } from "../../supabase/seed/diary";
import { barbers, clients, hoursFor } from "../../supabase/seed/shop";

// The seed is built around today's date, so check it on many different days.
const days = Array.from({ length: 40 }, (_, index) => addDays("2026-12-24", index * 9));

describe.each(days)("sample diary built on %s", (today) => {
  const diary = buildDiary(today, 12 * 60, () => false);
  const live = diary.filter((booking) => booking.status !== "cancelled");

  it("never double books, and keeps to working hours and breaks", () => {
    const chairs = Map.groupBy(live, (booking) => `${booking.barber} ${booking.date}`);
    for (const list of chairs.values()) {
      list.sort((a, b) => a.start - b.start);
      list.forEach((booking, index) => {
        const hours = hoursFor(weekdayOf(booking.date));
        const end = booking.start + booking.minutes;
        expect(booking.start).toBeGreaterThanOrEqual(minutesOf(hours.open));
        expect(end).toBeLessThanOrEqual(minutesOf(hours.close));
        expect(end <= minutesOf(hours.breakStart) || booking.start >= minutesOf(hours.breakEnd)).toBe(true);
        expect(barbers.find((barber) => barber.key === booking.barber)?.daysOff).not.toContain(weekdayOf(booking.date));
        const next = list[index + 1];
        if (next) expect(end).toBeLessThanOrEqual(next.start);
      });
    }
  });

  it("has exactly the overdue clients it means to have", () => {
    const overdue = clients.filter((_, index) => {
      const visits = live
        .filter((booking) => booking.client === index && booking.status === "completed")
        .map((booking) => Date.parse(booking.date) / 86_400_000)
        .sort((a, b) => a - b);
      if (visits.length < 3) return false;
      if (live.some((booking) => booking.client === index && booking.status === "confirmed")) return false;
      const gaps = visits.slice(1).map((day, position) => day - (visits[position] ?? day)).sort((a, b) => a - b);
      const middle = gaps.length / 2;
      const median = ((gaps[Math.ceil(middle) - 1] ?? 0) + (gaps[Math.floor(middle)] ?? 0)) / 2;
      return Date.parse(today) / 86_400_000 - (visits.at(-1) ?? 0) > median * 1.5;
    });
    expect(overdue).toEqual(clients.filter((client) => client.kind === "overdue"));
  });

  it("includes no-shows, cancellations and upcoming bookings", () => {
    for (const status of ["no_show", "cancelled", "confirmed"] as const) {
      expect(diary.filter((booking) => booking.status === status).length, status).toBeGreaterThan(2);
    }
  });
});
