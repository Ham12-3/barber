import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { addDays, londonDate, londonInstant } from "../../src/core/time";
import { createEmptyShop, expectAccessible, signIn } from "./helpers";

// The app with a stand-in for the AI switched on.
test.use({ baseURL: "http://localhost:3102" });

let shop: Awaited<ReturnType<typeof createEmptyShop>>;
let ids: Awaited<ReturnType<typeof shop.open>>;
const today = londonDate(new Date());

test.beforeEach(async () => {
  shop = await createEmptyShop();
  ids = await shop.open("Sam", "Jo");
  const id = randomUUID();
  await shop.sql`insert into app.clients ${shop.sql({ id, shop_id: shop.id, name: "Alex Test", email: "alex@example.com" })}`;
  await shop.sql`insert into app.consent_records ${shop.sql({
    shop_id: shop.id, client_id: id, purpose: "marketing_email", granted: true, wording: "Test", source: "test",
  })}`;
  await shop.sql`insert into app.bookings ${shop.sql([80, 60, 40].map((days) => ({
    shop_id: shop.id, client_id: id, barber_id: ids.barbers[0]!, service_id: ids.service, name_on_booking: "Alex Test",
    starts_at: londonInstant(addDays(today, -days), 600), ends_at: londonInstant(addDays(today, -days), 630),
    price_pence: 2200, source: "staff", status: "completed",
  })))}`;
});
test.afterEach(() => shop.remove());

/** The newest win-back email's links, as paths. */
async function emailLinks() {
  let links = { book: "", stop: "" };
  await expect(async () => {
    const lines = (await readFile(".dev-inbox.jsonl", "utf8")).split("\n").filter((line) => line.includes(shop.id));
    const body = lines.map((line) => JSON.parse(line) as { subject: string; body: string })
      .findLast((message) => message.subject.startsWith("Time for your next visit"))?.body ?? "";
    links = {
      book: /\/s\/[\w-]+\/book\?invite=[\w-]{43}/.exec(body)?.[0] ?? "", stop: /\/unsubscribe\/[\w-]{43}/.exec(body)?.[0] ?? "",
    };
    expect(links.book && links.stop).not.toBe("");
  }).toPass({ timeout: 10_000 });
  return links;
}

test("the owner wins a client back, and the results show it", async ({ page, browser }) => {
  await signIn(page, shop.email);
  await page.getByRole("link", { name: "Overdue clients (1)" }).click();
  await expect(page.getByRole("heading", { name: "Clients", exact: true })).toBeVisible();
  await expect(page.getByText("Last visit 40 days ago. Usually every 20 days.")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: /Alex Test/ }).click();
  await page.getByRole("button", { name: "Write a message" }).click();

  const message = page.getByLabel("Message");
  await expect(message).toHaveValue(/Sam would love to see you again/);
  await expect(page.getByText("The assistant wrote this.")).toBeVisible();
  await expectAccessible(page);
  // Nothing goes until it is approved.
  expect(await shop.sql`select 1 from app.outbound_messages where shop_id = ${shop.id} and kind = 'winback'`).toHaveLength(0);
  await message.fill("Hello again from all of us.");
  await page.getByRole("button", { name: "Approve and send" }).click();
  await expect(page.getByText(/Your message is on its way|You sent a message on/)).toBeVisible();
  const links = await emailLinks();

  const visitor = await (await browser.newContext({ baseURL: "http://localhost:3102" })).newPage();
  await visitor.goto(links.book);
  await visitor.getByRole("link", { name: /Haircut/ }).click();
  await expect(visitor.getByRole("heading", { name: "Haircut" })).toBeVisible();
  // The link stays with them as they change their mind.
  await visitor.getByRole("link", { name: "All services" }).click();
  await visitor.getByRole("link", { name: /Haircut/ }).click();
  await visitor.getByRole("link", { name: "Jo", exact: true }).click();
  await expect(visitor.getByRole("link", { name: "Jo", exact: true })).toHaveAttribute("aria-current", "true");
  await visitor.getByRole("link", { name: "Later dates" }).click();
  await expect(visitor).toHaveURL(/from=/);
  await visitor.getByRole("link", { name: /^10:00/ }).first().click();
  await visitor.getByLabel("Your name").fill("Alex Test");
  await visitor.getByLabel("Email", { exact: true }).fill("alex@example.com");
  await visitor.getByRole("button", { name: "Book for 10:00" }).click();
  await expect(visitor.getByRole("heading", { name: "You're booked in" })).toBeVisible();
  const [booking] = await shop.sql`select * from app.bookings where shop_id = ${shop.id} and status = 'confirmed'`;
  expect(booking).toMatchObject({ credited_to: "winback", barber_id: ids.barbers[1] });

  await page.reload();
  await expect(page.getByText("They booked from your message.")).toBeVisible();
  await page.goto(`/results?month=${londonDate(booking!.starts_at as Date).slice(0, 7)}`);
  await expect(page.getByText("1 still to come, worth £22")).toBeVisible();
  await expectAccessible(page);
  await page.getByText("See the booking").click();
  await page.getByRole("link", { name: /Alex Test/ }).click();
  await expect(page).toHaveURL(`/bookings/${booking!.id}`);
});

test("a client stops the emails, and only by pressing the button", async ({ page, browser }) => {
  await signIn(page, shop.email);
  await page.getByRole("link", { name: "Overdue clients (1)" }).click();
  await page.getByRole("link", { name: /Alex Test/ }).click();
  await page.getByRole("button", { name: "Write a message" }).click();
  await page.getByRole("button", { name: "Approve and send" }).click();
  const { stop } = await emailLinks();
  const choices = () => shop.sql`select granted from app.consent_records where shop_id = ${shop.id} order by position`;
  await page.request.get(stop);
  expect(await choices()).toHaveLength(1);

  const visitor = await (await browser.newContext({ baseURL: "http://localhost:3102" })).newPage();
  await visitor.goto(stop);
  await expectAccessible(visitor);
  await visitor.getByRole("button", { name: "Stop these emails" }).click();
  await expect(visitor.getByRole("heading", { name: "Offers and reminders are off" })).toBeVisible();
  expect((await choices()).at(-1)).toMatchObject({ granted: false });
});

test("the owner finds, downloads and deletes a client's data", async ({ page }) => {
  await signIn(page, shop.email);
  await page.getByRole("link", { name: "Clients", exact: true }).click();
  await page.getByLabel("Name or email").fill("alex");
  await page.getByRole("button", { name: "Find" }).click();
  await page.getByRole("link", { name: "Alex Test, alex@example.com" }).click();
  await expect(page.getByRole("heading", { name: "Alex Test" })).toBeVisible();
  const downloading = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download their data" }).click();
  const data = await readFile(await (await downloading).path(), "utf8");
  expect(JSON.parse(data)).toMatchObject({ client: { name: "Alex Test", email: "alex@example.com" } });

  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete their data" }).click();
  await expect(page).toHaveURL("/clients");
  const [row] = await shop.sql`select name, email from app.clients where shop_id = ${shop.id}`;
  expect(row).toEqual({ name: "Deleted client", email: null });
});

test("a barber can't open clients, results or a client's data", async ({ page }) => {
  const [person] = await shop.sql`select id from app.clients where shop_id = ${shop.id}`;
  await signIn(page, await shop.addBarberLogin(ids.barbers[0]!));
  await expect(page).toHaveURL("/today");
  for (const path of ["/clients", "/results", `/clients/${person!.id}`, `/clients/${person!.id}/export`]) {
    await page.goto(path);
    await expect(page).toHaveURL("/today");
  }
});

test("the owner changes when a regular counts as overdue", async ({ page }) => {
  await signIn(page, shop.email);
  await expect(page.getByRole("link", { name: "Overdue clients (1)" })).toBeVisible();
  await page.goto("/settings/shop");
  await page.getByLabel("When a regular counts as overdue").selectOption("3");
  await page.getByRole("button", { name: "Save client settings" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expectAccessible(page);
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: "Overdue clients (0)" })).toBeVisible();
});
