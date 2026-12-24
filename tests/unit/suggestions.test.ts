import { describe, expect, it } from "vitest";
import type { Appointment } from "@/core/chat";
import { ENQUIRIES, stillUseful, suggest, suggestForCards } from "@/core/suggestions";

const services = ["Haircut", "Skin fade", "Haircut and beard", "Kids' cut"];
const after = (reply: string, freeTimes: string[] = []) => suggest({ reply, services, barbers: ["Marcus", "Dani"], freeTimes });

describe("suggested replies", () => {
  it("offers only times the server found free", () => {
    expect(after("Marcus is busy at 15:00, but has 15:30, 16:15 or 15:30. Which suits you?", ["15:30", "16:15", "17:00"]))
      .toEqual(["15:30 please", "16:15 please", "What other times are free?"]);
    // Opening hours are not times to book.
    expect(after("We're open 09:00 to 18:00.").join()).not.toMatch(/\d/);
  });

  it("still offers the times when it asks for a name and email in the same breath", () => {
    const free = ["16:45", "17:00", "17:15"];
    expect(after("Yusuf is free at 16:45, 17:00 or 17:15. Which would you like, and what name and email should I use?", free))
      .toEqual(["16:45 please", "17:00 please", "17:15 please", "What other times are free?"]);
    // One time means they have already chosen it.
    expect(after("That's 17:00 with Yusuf. What name and email should I use?", free)).toEqual([]);
  });

  it("shows at most four times", () => {
    const free = ["10:00", "10:15", "10:30", "10:45", "11:00"];
    expect(after(free.join(", "), free)).toHaveLength(5);
  });

  it("offers the services it has just named, without splitting one into two", () => {
    expect(after("A skin fade is £28 and a haircut and beard is £32.")).toEqual(["Skin fade please", "Haircut and beard please"]);
    expect(after("A haircut and beard is £32.")).toContain("I'd like to book that");
  });

  it("answers the question that was asked", () => {
    expect(after("Which service would you like?")).toEqual(services.map((name) => `${name} please`));
    expect(after("What day would you like to come in?")).toContain("Tomorrow");
    expect(after("Do you mind which barber you see?")).toEqual(["Any barber", "Marcus", "Dani"]);
  });

  it.each(["Can I take your name and email?", "What's your email?", "Which email did you book with?"])(
    "stays quiet when only the client knows: %s", (reply) => {
      expect(after(reply)).toEqual([]);
    });

  it("falls back to common questions, leaving out ones already asked", () => {
    expect(after("Hello!")).toEqual(ENQUIRIES);
    const left = stillUseful(ENQUIRIES, ["What are your prices?"]);
    expect(left).toHaveLength(ENQUIRIES.length - 1);
    expect(left).not.toContain("What are your prices?");
    expect(stillUseful(["10:00 please"], ["10:00 please"])).toEqual(["10:00 please"]);
  });

  it("gives a way to say no to a proposal, and never a second yes", () => {
    const appointment = {} as Appointment;
    const proposal = (action: "book" | "move" | "cancel") => suggestForCards([{ kind: "proposal", action, appointment, was: null, name: null }]);
    expect(proposal("book")).toEqual(["No, a different time"]);
    expect(proposal("move")).toEqual(["No, a different time"]);
    expect(proposal("cancel")).toEqual(["No, keep my booking"]);
    expect(suggestForCards([{ kind: "code" }])).toEqual([]);
    expect(suggestForCards([])).toBeNull();
  });
});
