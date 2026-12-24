import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { addDays, formatDate, londonDate, londonInstant } from "../../src/core/time";
import { createEmptyShop, expectAccessible, signIn } from "./helpers";

// This server has a stand-in for the AI. See fake-claude.ts.
test.use({ baseURL: "http://localhost:3102" });

let shop: Awaited<ReturnType<typeof createEmptyShop>>;
test.beforeEach(async () => {
  shop = await createEmptyShop();
  await shop.open("Sam");
});
test.afterEach(() => shop.remove());

const tomorrow = addDays(londonDate(new Date()), 1);
const bookings = () => shop.sql`select * from app.bookings where shop_id = ${shop.id}`;
async function send(page: Page, text: string) {
  await page.getByLabel("Your message").fill(text);
  await page.getByRole("button", { name: "Send" }).click();
}
async function book(page: Page) {
  await page.goto(`/s/${shop.slug}`);
  await send(page, "Haircut tomorrow at 10 please");
  await page.getByRole("button", { name: "Yes, book it" }).click();
  await expect(page.getByRole("region", { name: "You're booked in" })).toBeVisible();
}
/** The newest code "sent" for this shop, from the fake provider's file. */
async function emailedCode() {
  let code = "";
  await expect(async () => {
    const lines = (await readFile(".dev-inbox.jsonl", "utf8")).split("\n").filter((line) => line.includes(shop.id));
    code = /Your code is (\d{6})/.exec(lines.at(-1) ?? "")?.[1] ?? "";
    expect(code).toMatch(/^\d{6}$/);
  }).toPass({ timeout: 5000 });
  return code;
}

test("a client books by chatting", async ({ page }) => {
  await page.goto(`/s/${shop.slug}`);
  await expect(page.getByText("Hi, I'm the AI assistant at Test Shop.")).toBeVisible();
  await expectAccessible(page);

  await send(page, "Haircut tomorrow at 10 please");
  const proposal = page.getByRole("region", { name: "Book this?" });
  await expect(proposal.getByText(`${formatDate(londonInstant(tomorrow, 600))}, 10:00`)).toBeVisible();
  await expect(proposal.getByText("£22")).toBeVisible();
  await expect(proposal.getByText("Sam")).toBeVisible();
  await expectAccessible(page);
  expect(await bookings()).toHaveLength(0);

  await page.getByRole("button", { name: "Yes, book it" }).click();
  await expect(page.getByRole("region", { name: "You're booked in" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Yes, book it" })).toHaveCount(0);
  await expectAccessible(page);
  expect(await bookings()).toMatchObject([{ status: "confirmed", source: "ai", price_pence: 2200, starts_at: londonInstant(tomorrow, 600) }]);

  // The chat is still there after a reload, and the link opens the booking.
  await page.reload();
  await page.getByRole("link", { name: "Open and save this booking" }).click();
  await expect(page.getByRole("heading", { name: "You're booked in" })).toBeVisible();
});

test("cancelling needs the code from the client's email", async ({ page, browser, baseURL }) => {
  await book(page);
  const visitor = await (await browser.newContext({ baseURL })).newPage();
  await visitor.goto(`/s/${shop.slug}`);
  // Another browser starts with nothing.
  await expect(visitor.getByRole("region", { name: "You're booked in" })).toHaveCount(0);
  await send(visitor, "Cancel my appointment");
  await expect(visitor.getByLabel("Code from your email")).toBeVisible();
  await expectAccessible(visitor);

  const code = await emailedCode();
  await visitor.getByLabel("Code from your email").fill(code === "111111" ? "222222" : "111111");
  await visitor.getByRole("button", { name: "Check code" }).click();
  await expect(visitor.getByText("That code didn't work.")).toBeVisible();
  await visitor.getByLabel("Code from your email").fill(code);
  await visitor.getByRole("button", { name: "Check code" }).click();

  await expect(visitor.getByRole("region", { name: "Cancel this booking?" })).toBeVisible();
  expect(await bookings()).toMatchObject([{ status: "confirmed" }]);
  await visitor.getByRole("button", { name: "Yes, cancel it" }).click();
  await expect(visitor.getByRole("region", { name: "Your booking is cancelled" })).toBeVisible();
  expect(await bookings()).toMatchObject([{ status: "cancelled", cancelled_by: "client" }]);
});

test("the owner takes over a chat and hands it back", async ({ page, browser, baseURL }) => {
  await page.goto(`/s/${shop.slug}`);
  await send(page, "Hello");
  await expect(page.getByText("How can I help?")).toBeVisible();
  await page.getByRole("button", { name: "Ask for a person" }).click();
  await expect(page.getByText("I've passed this to the team at Test Shop.")).toBeVisible();
  await expectAccessible(page);

  const owner = await (await browser.newContext({ baseURL })).newPage();
  await signIn(owner, shop.email);
  await owner.getByRole("link", { name: /^Inbox/ }).click();
  await expect(owner.getByRole("link", { name: "Inbox 1 waiting" })).toBeVisible();
  await expectAccessible(owner);
  await owner.getByRole("link", { name: /New visitor/ }).click();
  await expect(owner.getByText("Asked for a person. The assistant is off.")).toBeVisible();
  await expectAccessible(owner);
  await owner.getByLabel("Reply to the client").fill("Hi, it's the owner.");
  await owner.getByRole("button", { name: "Send reply" }).click();
  await expect(owner.getByText("Sent.")).toBeVisible();
  await expect(owner.getByLabel("Reply to the client")).toHaveValue("");
  await expect(page.getByText("Hi, it's the owner.")).toBeVisible({ timeout: 10_000 });

  await send(page, "Haircut tomorrow at 10 please");
  await expect(page.getByLabel("Your message")).toHaveValue("");
  await expect(page.getByRole("region", { name: "Book this?" })).toHaveCount(0);
  await owner.getByRole("button", { name: "Turn the assistant back on" }).click();
  await expect(owner.getByText("The assistant is answering.")).toBeVisible();
  await expect(page.getByText("The assistant is back on.")).toBeVisible({ timeout: 10_000 });
  await send(page, "Haircut tomorrow at 10 please");
  await expect(page.getByRole("region", { name: "Book this?" })).toBeVisible();
});

test("the booking form takes over when the AI budget is spent", async ({ page }) => {
  await shop.sql`update app.shops set ai_cap_pence = 0 where id = ${shop.id}`;
  await page.goto(`/s/${shop.slug}`);
  await expect(page).toHaveURL(new RegExp(`/s/${shop.slug}/book$`));
  await expect(page.getByRole("heading", { name: "Book an appointment" })).toBeVisible();
});

test("the chat is easy to find, and its links go when it is off", async ({ page, browser, baseURL }) => {
  const owner = await (await browser.newContext({ baseURL })).newPage();
  await signIn(owner, shop.email);
  await owner.getByRole("link", { name: "Client chat" }).click();
  await expect(owner.getByText("Hi, I'm the AI assistant at Test Shop.")).toBeVisible();

  const form = `/s/${shop.slug}/book`;
  const link = page.getByRole("link", { name: "Chat with our AI assistant" });
  await page.goto(form);
  await expectAccessible(page);
  await link.click();
  await expect(page.getByText("Hi, I'm the AI assistant at Test Shop.")).toBeVisible();

  // Booking by chat would lose track of the win-back message that brought them.
  await page.goto(`${form}?invite=${"a".repeat(43)}`);
  await expect(page.getByRole("heading", { name: "Book an appointment" })).toBeVisible();
  await expect(link).toHaveCount(0);

  await shop.sql`update app.shops set ai_cap_pence = 0 where id = ${shop.id}`;
  await page.goto(form);
  await expect(page.getByRole("heading", { name: "Book an appointment" })).toBeVisible();
  await expect(link).toHaveCount(0);
  await owner.goto("/dashboard");
  await expect(owner.getByRole("link", { name: "Booking page" })).toBeVisible();
  await expect(owner.getByRole("link", { name: "Client chat" })).toHaveCount(0);
  await owner.context().close();
});

test("a client can tap a suggestion instead of typing", async ({ page }) => {
  await page.goto(`/s/${shop.slug}`);
  const suggested = page.getByRole("group", { name: "Suggested replies" });
  await expect(suggested.getByRole("button")).toHaveCount(6);
  await expectAccessible(page);
  await suggested.getByRole("button", { name: "When are you open?" }).click();
  await expect(page.getByText("How can I help?")).toBeVisible();
  await expect(page.getByRole("log").getByText("When are you open?")).toHaveCount(1);
  await expect(suggested.getByRole("button", { name: "Where are you?" })).toBeVisible();

  // They come back after a reload, and make way for the box that matters.
  await page.reload();
  await expect(suggested.getByRole("button", { name: "Where are you?" })).toBeVisible();
  await suggested.getByRole("button", { name: "I'd like to book" }).click();
  await expect(page.getByText("How can I help?")).toHaveCount(2);
  await send(page, "Haircut tomorrow at 10 please");
  await expect(suggested.getByRole("button")).toHaveText(["No, a different time"]);
  await expectAccessible(page);
  expect(await bookings()).toHaveLength(0);
});

test("starting again gives a clean chat", async ({ page }) => {
  await page.goto(`/s/${shop.slug}`);
  await send(page, "Hello");
  await expect(page.getByText("How can I help?")).toBeVisible();
  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Start again" }).click();
  await expect(page.getByText("How can I help?")).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("How can I help?")).toHaveCount(0);
});

test("a built app has no development inbox, and other sites cannot post to a chat", async ({ request }) => {
  expect((await request.get("/dev/inbox")).status()).toBe(404);
  const url = `/s/${shop.slug}/chat`;
  expect((await request.post(url, { form: { type: "person" } })).status()).toBe(415);
  expect((await request.post(url, { data: { type: "message", text: "x".repeat(1001) } })).status()).toBe(400);
  expect((await request.post(url, { data: { type: "code", code: "123456" } })).status()).toBe(404);
});
