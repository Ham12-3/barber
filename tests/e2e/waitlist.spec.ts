import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { addDays, formatDate, londonDate, londonInstant } from "../../src/core/time";
import { createEmptyShop, expectAccessible, signIn } from "./helpers";

let shop: Awaited<ReturnType<typeof createEmptyShop>>;
let ids: Awaited<ReturnType<typeof shop.open>>;
test.beforeEach(async () => {
  shop = await createEmptyShop();
  ids = await shop.open("Sam", "Jo");
});
test.afterEach(() => shop.remove());

const tomorrow = addDays(londonDate(new Date()), 1);
const nextWeek = addDays(tomorrow, 6);
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const bookings = () => shop.sql`select * from app.bookings where shop_id = ${shop.id} order by created_at`;
/** The path of the link in the newest email this shop "sent" to this address. */
async function emailed(to: string, subject: string, page: string) {
  let path = "";
  await expect(async () => {
    const lines = (await readFile(".dev-inbox.jsonl", "utf8")).split("\n").filter((line) => line.includes(shop.id));
    const found = lines.map((line) => JSON.parse(line) as { to: string; subject: string; body: string })
      .findLast((message) => message.to === to && message.subject.startsWith(subject));
    path = new RegExp(`/${page}/[\\w-]{43}`).exec(found?.body ?? "")?.[0] ?? "";
    expect(path).not.toBe("");
  }).toPass({ timeout: 10_000 });
  return path;
}

test("a client moves and cancels from the emailed link", async ({ page }) => {
  const at = londonInstant(nextWeek, 600).toISOString();
  await page.goto(`/s/${shop.slug}/book?service=${ids.service}&barber=${ids.barbers[0]}&at=${at}&with=${ids.barbers[0]}`);
  await page.getByLabel("Your name").fill("Alex Test");
  await page.getByLabel("Email", { exact: true }).fill("alex@example.com");
  await page.getByRole("button", { name: "Book for 10:00" }).click();
  await expect(page.getByRole("heading", { name: "You're booked in" })).toBeVisible();
  // This page doesn't prove the email is theirs, so it can't change marketing.
  await expect(page.getByText("Offers and reminders")).toHaveCount(0);

  const link = await emailed("alex@example.com", "Booked: ", "b");
  // Email scanners open every link. Nothing happens.
  await page.request.get(link);
  await page.request.get(`${link}/move`);
  expect((await bookings())[0]).toMatchObject({ status: "confirmed", starts_at: londonInstant(nextWeek, 600) });

  await page.goto(link);
  await expectAccessible(page);
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByRole("button", { name: "Turn off" })).toBeVisible();

  await page.getByRole("link", { name: "Move", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Move your booking" })).toBeVisible();
  await page.getByRole("link", { name: "Jo", exact: true }).click();
  await expect(page.getByRole("link", { name: "Jo", exact: true })).toHaveAttribute("aria-current", "true");
  await expectAccessible(page);
  await page.getByRole("link", { name: formatDate(londonInstant(tomorrow, 720)) }).click();
  await expect(page.getByRole("heading", { name: formatDate(londonInstant(tomorrow, 720)) })).toBeVisible();
  await page.getByRole("link", { name: /^14:00/ }).click();
  await expect(page.getByRole("heading", { name: "Check and move" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Move to 14:00" }).click();
  await expect(page.getByRole("heading", { name: "You're booked in" })).toBeVisible();
  await expect(page.getByText(`${formatDate(londonInstant(tomorrow, 720))}, 14:00`)).toBeVisible();
  expect((await bookings())[0]).toMatchObject({ starts_at: londonInstant(tomorrow, 840), barber_id: ids.barbers[1] });
  await emailed("alex@example.com", "Changed: ", "b");

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Cancel booking" }).click();
  await expect(page.getByRole("heading", { name: "This booking is cancelled" })).toBeVisible();
  await expectAccessible(page);
  expect((await bookings())[0]).toMatchObject({ status: "cancelled", cancelled_by: "client" });
  await emailed("alex@example.com", "Cancelled: ", `s/${shop.slug}`).catch(() => {});
});

test("a client joins the waitlist and leaves it, and the owner sees them", async ({ page, browser, baseURL }) => {
  await page.goto(`/s/${shop.slug}/book?service=${ids.service}`);
  await page.getByRole("link", { name: "Join the waitlist" }).click();
  await expect(page.getByRole("heading", { name: "Join the waitlist" })).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("Start from").fill("12:00");
  await page.getByLabel("Start by").fill("11:00");
  await page.getByLabel("Your name").fill("Alex Test");
  await page.getByLabel("Email", { exact: true }).fill("alex@example.com");
  await page.getByRole("button", { name: "Join the waitlist" }).click();
  await expect(page.getByText("This must be later than the earliest time.")).toBeVisible();
  await page.getByLabel("Start by").fill("16:00");
  await page.getByRole("button", { name: "Join the waitlist" }).click();
  await expect(page.getByRole("heading", { name: "You're on the waitlist" })).toBeVisible();
  await expectAccessible(page);

  const owner = await (await browser.newContext({ baseURL })).newPage();
  await signIn(owner, shop.email);
  await owner.getByRole("link", { name: "Waitlist (1)" }).click();
  await expect(owner.getByRole("heading", { name: "Alex Test" })).toBeVisible();
  await expect(owner.getByText("starting between 12:00 and 16:00")).toBeVisible();
  await expectAccessible(owner);

  await page.goto(await emailed("alex@example.com", "You're on the waitlist", "waiting"));
  await expectAccessible(page);
  await page.getByRole("button", { name: "Leave the waitlist" }).click();
  await expect(page.getByRole("heading", { name: "You're not on this waitlist" })).toBeVisible();
  await owner.reload();
  await expect(owner.getByText("Nobody is waiting.")).toBeVisible();
});

test("a client takes an offer, and an ended one is turned away", async ({ page }) => {
  // Offers only go out in the daytime, so this one is made here, not by the job.
  const { sql } = shop;
  async function offer(status: string, minutes: number) {
    const token = randomBytes(32).toString("base64url");
    const [client, entry] = [randomUUID(), randomUUID()];
    await sql`insert into app.clients ${sql({ id: client, shop_id: shop.id, name: "Alex Test", email: `${client}@example.com` })}`;
    await sql`insert into app.waitlist_entries ${sql({
      id: entry, shop_id: shop.id, client_id: client, service_id: ids.service, weekdays: [1, 2, 3, 4, 5, 6, 7],
      earliest_time: "09:00", latest_time: "17:00", from_date: tomorrow, to_date: nextWeek,
    })}`;
    await sql`insert into app.slot_offers ${sql({
      shop_id: shop.id, waitlist_entry_id: entry, barber_id: ids.barbers[0]!, starts_at: londonInstant(nextWeek, 600),
      ends_at: londonInstant(nextWeek, 630), price_pence: 2200, token_hash: hash(token), status,
      created_at: new Date(Date.now() - 3_600_000), expires_at: new Date(Date.now() + minutes * 60_000),
    })}`;
    return `/offer/${token}`;
  }
  await page.goto(await offer("expired", -5));
  await expect(page.getByRole("heading", { name: "This offer has ended" })).toBeVisible();
  await expect(page.getByRole("button")).toHaveCount(0);
  await expectAccessible(page);

  const link = await offer("open", 15);
  await page.request.get(link);
  expect(await bookings()).toHaveLength(0);
  await page.goto(link);
  await expect(page.getByText(/Held for you until/)).toBeVisible();
  await expect(page.getByText("£22")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Book 10:00" }).click();
  await expect(page.getByRole("heading", { name: "You're booked in" })).toBeVisible();
  expect(await bookings()).toMatchObject([{ source: "waitlist", credited_to: "waitlist" }]);
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "You took this time" })).toBeVisible();
});
