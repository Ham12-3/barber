import { describe, expect, it } from "vitest";
import { cancelledEmail, confirmedEmail, formatMinutes, offerEmail, reminderEmail, waitlistEmail } from "@/core/emails";
import { isOfferTime, offerMinutes } from "@/core/offers";
import { formatWanted, formatWeekdays, hasPossibleDay } from "@/core/waitlist";

const now = new Date("2031-03-03T12:00:00Z");
const inMinutes = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

describe("how long an offer lasts", () => {
  it.each([
    [59, null], [60, 10], [239, 10], [240, 15], [1439, 15], [1440, 30], [10_000, 30],
  ])("a slot %i minutes away is held for %s minutes", (away, expected) => {
    expect(offerMinutes(inMinutes(away), now, 30)).toBe(expected);
  });

  it("never lasts longer than the shop's own setting", () => {
    expect([90, 600, 5000].map((away) => offerMinutes(inMinutes(away), now, 5))).toEqual([5, 5, 5]);
  });
});

describe("when offers go out", () => {
  it.each([
    // Winter time.
    ["2031-01-07T07:59:00Z", false], ["2031-01-07T08:00:00Z", true], ["2031-01-07T20:59:00Z", true], ["2031-01-07T21:00:00Z", false],
    // Summer time, when London is an hour ahead of UTC.
    ["2031-07-08T06:59:00Z", false], ["2031-07-08T07:00:00Z", true], ["2031-07-08T19:59:00Z", true], ["2031-07-08T20:00:00Z", false],
    // The mornings the clocks change.
    ["2031-03-30T06:59:00Z", false], ["2031-03-30T07:00:00Z", true], ["2031-10-26T07:59:00Z", false], ["2031-10-26T08:00:00Z", true],
  ])("%s is %s", (time, expected) => {
    expect(isOfferTime(new Date(time))).toBe(expected);
  });
});

describe("what someone on the waitlist wants", () => {
  const wanted = { weekdays: [5, 1], earliest: 540, latest: 1020, from: "2031-03-03", to: "2031-03-14" };

  it("reads as plain words", () => {
    expect(formatWeekdays([1, 2, 3, 4, 5, 6, 7])).toBe("Any day");
    expect(formatWanted(wanted)).toBe(
      "Monday or Friday, starting between 09:00 and 17:00, from Monday 3 March to Friday 14 March");
    expect(formatWanted({ ...wanted, weekdays: [1], to: "2031-03-03" })).toContain("on Monday 3 March");
  });

  it("notices dates that never include one of the days", () => {
    expect(hasPossibleDay({ ...wanted, weekdays: [7], to: "2031-03-08" })).toBe(false);
    expect(hasPossibleDay({ ...wanted, weekdays: [7], to: "2031-03-09" })).toBe(true);
    expect(hasPossibleDay({ ...wanted, to: "2031-03-01" })).toBe(false);
  });
});

describe("emails", () => {
  const shop = { name: "Test Shop", address: "1 High Street" };
  // 10:30 in London, because the clocks have gone forward.
  const appointment = {
    service: "Haircut", barber: "Sam", price_pence: 2250,
    starts_at: new Date("2031-04-01T09:30:00Z"), ends_at: new Date("2031-04-01T10:00:00Z"),
  };
  const data = { shop, appointment, link: "https://example.com/b/x", cutoffMinutes: 120 };

  it("give the details in London time, and the link", () => {
    const { subject, body } = confirmedEmail({ ...data, askedForMarketing: false });
    expect(subject).toBe("Booked: Tuesday 1 April at 10:30 at Test Shop");
    for (const part of ["Haircut with Sam", "£22.50", "1 High Street", "until 2 hours before", data.link]) expect(body).toContain(part);
    expect(body).not.toContain("offers and reminders");
    expect(confirmedEmail({ ...data, askedForMarketing: true }).body).toContain("stay off unless you turn them on");
    expect(reminderEmail(data).body).toContain(data.link);
  });

  it("say how long an offer is held", () => {
    const { body } = offerEmail({ shop, appointment, expiresAt: new Date("2031-03-31T11:15:00Z"), link: "L", leaveLink: "OUT" });
    expect(body).toContain("held for you until 12:15");
    expect(body).toContain("OUT");
  });

  it("offer a way back after a cancellation, and off the waitlist", () => {
    expect(cancelledEmail({ shop, appointment, bookLink: "BOOK" }).body).toContain("BOOK");
    const { body } = waitlistEmail({
      shop, service: "Haircut", barber: null, leaveLink: "OUT",
      wanted: { weekdays: [2], earliest: 540, latest: 600, from: "2031-04-01", to: "2031-04-08" },
    });
    expect(body).toContain("any barber");
    expect(body).toContain("OUT");
  });

  it("write lengths as people say them", () => {
    expect([1, 45, 60, 90, 120].map(formatMinutes)).toEqual(["1 minute", "45 minutes", "1 hour", "90 minutes", "2 hours"]);
  });
});
