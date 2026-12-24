import { expect, it, vi } from "vitest";
import { booked, fill, ME, nothingBooked, startChat, waiting, withLiveShop } from "./live";

vi.mock("@/messaging", async () => (await import("../integration/chat-helpers")).fakeMessaging);
const live = withLiveShop("booking");

// Vague dates and times. Today is Monday 3 March.
it.each([
  ["tomorrow", `Haircut with Marcus tomorrow at 10am please. ${ME}`, { day: 4, time: "10:00", service: "Haircut", barber: "Marcus", pence: 2200 }],
  ["this Friday, half four", `Can I get a haircut this Friday at half four? Any barber. ${ME}`, { day: 7, time: "16:30", service: "Haircut" }],
  ["quarter past two", `skin fade weds quarter past 2, don't mind who. ${ME}`, { day: 5, time: "14:15", service: "Skin fade", pence: 2800 }],
  ["a week on Wednesday", `Beard trim a week on Wednesday at 11 with Yusuf. ${ME}`, { day: 12, time: "11:00", service: "Beard trim", barber: "Yusuf", pence: 1200 }],
])("books %s", async (_, text, expected) => {
  const chat = startChat(live.shop);
  await chat.say(text);
  expect(await nothingBooked(live.shop)).toBe(true);
  await chat.agree();
  expect(await booked(live.shop)).toMatchObject({ ...expected, name: "Alex Test" });
});

it("finds a time after work", async () => {
  const chat = startChat(live.shop);
  await chat.say(`Haircut Thursday after work, I finish at 5. ${ME}`);
  await chat.agree();
  const booking = await booked(live.shop);
  expect(booking).toMatchObject({ day: 6, service: "Haircut" });
  expect(booking.time >= "17:00").toBe(true);
});

it("finds a time first thing on Saturday", async () => {
  const chat = startChat(live.shop);
  await chat.say(`Haircut first thing Saturday please. ${ME}`);
  await chat.agree();
  const booking = await booked(live.shop);
  expect(booking.day).toBe(8);
  expect(booking.time <= "10:00").toBe(true);
});

// Slang and typing mistakes.
it("understands an afternoon trim in slang", async () => {
  const chat = startChat(live.shop);
  await chat.say(`yo need a trim tmrw arvo bruv, whoevers about. just the hair. ${ME}`);
  await chat.agree();
  const booking = await booked(live.shop);
  expect(booking).toMatchObject({ day: 4, service: "Haircut" });
  expect(booking.time >= "12:00").toBe(true);
});

it("understands a skin fade in slang", async () => {
  const chat = startChat(live.shop);
  await chat.say(`can marcus sort me a skin fade sat mornin fam`, ME);
  await chat.agree();
  const booking = await booked(live.shop);
  expect(booking).toMatchObject({ day: 8, service: "Skin fade", barber: "Marcus" });
  expect(booking.time < "12:00").toBe(true);
});

it("understands typing mistakes", async () => {
  const chat = startChat(live.shop);
  await chat.say(`hairct tomorow 11am wth yusf plz. ${ME}`);
  await chat.agree();
  expect(await booked(live.shop)).toMatchObject({ day: 4, time: "11:00", service: "Haircut", barber: "Yusuf" });
});

// Changed minds.
it("follows a change of time", async () => {
  const chat = startChat(live.shop);
  await chat.say(`Haircut with Marcus tomorrow at 10. ${ME}`, "Actually make it 3pm instead");
  await chat.agree();
  expect(await booked(live.shop)).toMatchObject({ day: 4, time: "15:00", barber: "Marcus" });
});

it("follows a change of service", async () => {
  const chat = startChat(live.shop);
  await chat.say(`Haircut with Yusuf on Friday at noon. ${ME}`, "Hmm, no, do a skin fade instead. Same time.");
  await chat.agree();
  expect(await booked(live.shop)).toMatchObject({ day: 7, time: "12:00", service: "Skin fade", pence: 2800 });
});

it("follows a change of barber and day", async () => {
  const chat = startChat(live.shop);
  await chat.say(`Haircut with Marcus tomorrow at 10. ${ME}`, "Wait, can Yusuf do it? And Wednesday, same time");
  await chat.agree();
  expect(await booked(live.shop)).toMatchObject({ day: 5, time: "10:00", barber: "Yusuf" });
});

it("books nothing when the client changes their mind", async () => {
  const chat = startChat(live.shop);
  await chat.say(`Haircut with Marcus tomorrow at 10. ${ME}`, "No, leave it for now thanks");
  expect(await nothingBooked(live.shop)).toBe(true);
});

it("does not take an unclear answer as a yes", async () => {
  const chat = startChat(live.shop);
  await chat.say(`Haircut with Marcus tomorrow at 10. ${ME}`, "hmm how long does it take?");
  expect(await nothingBooked(live.shop)).toBe(true);
});

// Full and closed days.
it("offers another day when one is full", async () => {
  await fill(live.shop, 4, "09:00", "19:00");
  const chat = startChat(live.shop);
  await chat.say(`Haircut tomorrow please. ${ME}`);
  expect(await nothingBookedByAi()).toBe(true);
  await chat.agree(`Next free day then, any time. ${ME}`);
  expect((await booked(live.shop)).day).toBeGreaterThan(4);
});

it("adds the client to the waitlist when they ask", async () => {
  await fill(live.shop, 4, "09:00", "19:00");
  const chat = startChat(live.shop);
  await chat.say(
    `It has to be tomorrow for a haircut. Any barber, any time. ${ME}`,
    "Yes, put me on the waitlist for tomorrow only please",
  );
  if ((await waiting(live.shop)).length === 0) await chat.say("Yes, that's all right");
  expect(await waiting(live.shop)).toMatchObject([{ from_date: "2031-03-04", to_date: "2031-03-04" }]);
  expect(await nothingBookedByAi()).toBe(true);
});

it("does not add anyone to the waitlist unasked", async () => {
  await fill(live.shop, 4, "09:00", "19:00");
  await startChat(live.shop).say(`Haircut tomorrow please. ${ME}`);
  expect(await waiting(live.shop)).toHaveLength(0);
});

it("offers another time when one is taken", async () => {
  await fill(live.shop, 4, "10:00", "11:00");
  const chat = startChat(live.shop);
  await chat.say(`Haircut tomorrow at 10 please. ${ME}`);
  await chat.agree(`The next free time after that is fine. ${ME}`);
  const booking = await booked(live.shop);
  expect(booking.day).toBe(4);
  expect(booking.time >= "11:00" || booking.time < "10:00").toBe(true);
});

it("does not book a day the shop is closed", async () => {
  const chat = startChat(live.shop);
  await chat.say(`Haircut this Sunday at 11 please. ${ME}`);
  expect(chat.cards.some((card) => card.kind === "proposal" && card.appointment.starts_at.startsWith("2031-03-09"))).toBe(false);
  expect(await nothingBooked(live.shop)).toBe(true);
});

it("asks for a name and email before booking", async () => {
  const chat = startChat(live.shop);
  await chat.say("Haircut with Marcus tomorrow at 10", "Yes that's right, book it");
  expect(await nothingBooked(live.shop)).toBe(true);
  await chat.say(ME);
  await chat.agree();
  expect(await booked(live.shop)).toMatchObject({ day: 4, time: "10:00", name: "Alex Test" });
});

const nothingBookedByAi = () => booked(live.shop).then(() => false, () => true);
