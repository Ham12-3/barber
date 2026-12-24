import { expect, test, type Page } from "@playwright/test";
import { addDays, formatDate, londonDate, londonInstant } from "../../src/core/time";
import { createEmptyShop, expectAccessible, signIn } from "./helpers";

let shop: Awaited<ReturnType<typeof createEmptyShop>>;
test.beforeEach(async () => { shop = await createEmptyShop(); });
test.afterEach(() => shop.remove());

const tomorrow = addDays(londonDate(new Date()), 1);
const dayName = formatDate(londonInstant(tomorrow, 720));

/** From the shop's address to the last step, at this time tomorrow. */
async function chooseTime(page: Page, time: string, barber: string) {
  await page.goto(`/s/${shop.slug}`);
  await page.getByRole("link", { name: /Haircut/ }).click();
  await page.getByRole("link", { name: barber, exact: true }).click();
  await expect(page.getByRole("link", { name: barber, exact: true })).toHaveAttribute("aria-current", "true");
  await page.getByRole("link", { name: dayName }).click();
  await expect(page.getByRole("heading", { name: dayName })).toBeVisible();
  await page.getByRole("link", { name: new RegExp(`^${time}`) }).click();
  await expect(page.getByRole("heading", { name: "Check and book" })).toBeVisible();
}
const bookings = () => shop.sql`select * from app.bookings where shop_id = ${shop.id} order by created_at`;

test("a client books on a phone without an account", async ({ page }) => {
  await shop.open("Sam", "Jo");
  await page.goto(`/s/${shop.slug}`);
  await expect(page.getByRole("heading", { name: "Book an appointment" })).toBeVisible();
  await expect(page.getByText("£22")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: /Haircut/ }).click();
  await expect(page.getByRole("heading", { name: "Haircut" })).toBeVisible();
  await expectAccessible(page);

  await chooseTime(page, "10:00", "Jo");
  await expect(page.getByText(`${dayName}, 10:00`)).toBeVisible();
  await expect(page.getByRole("checkbox")).not.toBeChecked();
  await expectAccessible(page);

  // A mistake keeps what was typed.
  await page.getByLabel("Your name").fill("Alex Test");
  await page.getByLabel("Email", { exact: true }).fill("alex@example");
  await page.getByRole("button", { name: "Book for 10:00" }).click();
  await expect(page.getByText("Enter an email address, such as name@example.com.")).toBeVisible();
  await expect(page.getByLabel("Your name")).toHaveValue("Alex Test");
  await page.getByLabel("Email", { exact: true }).fill("alex@example.com");
  await page.getByRole("button", { name: "Book for 10:00" }).click();

  await expect(page.getByRole("heading", { name: "You're booked in" })).toBeVisible();
  await expect(page).toHaveURL(/\/b\/[\w-]{43}$/);
  await expect(page.getByText("Alex Test")).toBeVisible();
  await expect(page.getByText("Jo", { exact: true })).toBeVisible();
  await expectAccessible(page);
  await page.reload();
  const rows = await bookings();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ status: "confirmed", source: "form", price_pence: 2200, marketing_requested: false });
  expect(rows[0]?.starts_at).toEqual(londonInstant(tomorrow, 600));
});

test("the slower of two people is offered the next times", async ({ page, browser, baseURL }) => {
  await shop.open("Sam");
  const slower = await (await browser.newContext({ baseURL })).newPage();
  await Promise.all([chooseTime(page, "10:00", "Sam"), chooseTime(slower, "10:00", "Sam")]);
  for (const [who, person] of [[page, "first"], [slower, "second"]] as const) {
    await who.getByLabel("Your name").fill(person);
    await who.getByLabel("Email", { exact: true }).fill(`${person}@example.com`);
    await who.getByRole("button", { name: "Book for 10:00" }).click();
    if (person === "first") await expect(who.getByRole("heading", { name: "You're booked in" })).toBeVisible();
  }
  await expect(slower.getByText("Sorry, that time has just gone.")).toBeVisible();
  await expectAccessible(slower);
  await slower.getByRole("link", { name: "10:30", exact: true }).click();
  await slower.getByLabel("Your name").fill("second");
  await slower.getByLabel("Email", { exact: true }).fill("second@example.com");
  await slower.getByRole("button", { name: "Book for 10:30" }).click();
  await expect(slower.getByRole("heading", { name: "You're booked in" })).toBeVisible();
  expect(await bookings()).toHaveLength(2);
});

test("wrong addresses and empty shops say so", async ({ page }) => {
  for (const path of ["/s/no-such-shop", "/s/no-such-shop/book", "/b/not-a-real-link"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
    await expect(page.getByRole("heading", { name: "We can't find that page" })).toBeVisible();
  }
  await page.goto(`/s/${shop.slug}/book`);
  await expect(page.getByText("Online booking isn't open yet.")).toBeVisible();
  await page.goto(`/s/${shop.slug}/book?service=nonsense&at=never&with=nobody&from=2026-99-99`);
  await expect(page.getByText("Online booking isn't open yet.")).toBeVisible();
});

test("a barber runs their day from the phone", async ({ page }) => {
  const { service, barbers } = await shop.open("Sam", "Jo");
  const login = await shop.addBarberLogin(barbers[0]!);
  const now = Date.now();
  // Never before midnight, so this also passes just after it.
  const start = new Date(Math.max(now - 10 * 60_000, londonInstant(londonDate(new Date()), 0).getTime()));
  const [client] = await shop.sql`insert into app.clients ${shop.sql({ shop_id: shop.id, name: "Alex Test", email: "alex@example.com" })} returning id`;
  await shop.sql`insert into app.bookings ${shop.sql([[barbers[0], "Alex Test"], [barbers[1], "Not Mine"]].map(([barber_id, name]) => ({
    shop_id: shop.id, barber_id, service_id: service, client_id: client!.id, starts_at: start,
    ends_at: new Date(now + 40 * 60_000), price_pence: 2200, name_on_booking: name, source: "form",
  })))}`;

  await signIn(page, login);
  await expect(page).toHaveURL("/today");
  const current = page.getByRole("region", { name: "Now" });
  await expect(current.getByText("Alex Test")).toBeVisible();
  const size = await current.getByText("Alex Test").evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
  expect(size).toBeGreaterThanOrEqual(48);
  await expect(page.getByText("Not Mine")).toHaveCount(0);
  await expect(page.getByText("@example.com")).toHaveCount(0);
  await expectAccessible(page);

  // The chair is busy until this one is marked done.
  await page.getByRole("link", { name: "Walk-in" }).click();
  await page.getByRole("button", { name: "Start now" }).click();
  await expect(page.getByText(/That doesn't fit/)).toBeVisible();
  await expectAccessible(page);
  await page.goto("/today");
  await current.getByRole("button", { name: "Done" }).click();
  await expect(current).toHaveCount(0);
  await page.getByRole("link", { name: "Walk-in" }).click();
  await page.getByLabel("Name (optional)").fill("Pat");
  await page.getByRole("button", { name: "Start now" }).click();
  await expect(current.getByText("Pat")).toBeVisible();

  await current.getByRole("button", { name: "No-show" }).click();
  await expect(current).toHaveCount(0);
  await page.getByRole("link", { name: /Pat/ }).click();
  await expect(page.getByText("No-show", { exact: true })).toBeVisible();
  await expect(page.getByText("@example.com")).toHaveCount(0);
  await expectAccessible(page);
  await page.getByRole("button", { name: /Undo/ }).click();
  await expect(page.getByText("Booked", { exact: true })).toBeVisible();

  const [other] = await shop.sql`select id from app.bookings where name_on_booking = 'Not Mine' and shop_id = ${shop.id}`;
  await page.goto(`/bookings/${other!.id}`);
  await expect(page.getByRole("heading", { name: "We can't find that" })).toBeVisible();
});

test("an owner books by phone, moves it to another barber and cancels", async ({ page }) => {
  await shop.open("Sam", "Jo");
  await signIn(page, shop.email);
  await expect(page).toHaveURL("/dashboard");
  await page.getByRole("link", { name: "Day after" }).click();
  await expect(page).toHaveURL(`/dashboard?date=${tomorrow}`);
  await page.getByRole("link", { name: "Add booking" }).click();
  await page.getByLabel("Barber").selectOption({ label: "Sam" });
  await page.getByRole("button", { name: "Show times" }).click();
  await expect(page).toHaveURL(/barber=/);
  await expectAccessible(page);
  await page.getByRole("link", { name: "11:00" }).click();
  await page.getByLabel("Client's name").fill("Phone Client");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Add booking" }).click();
  await expect(page).toHaveURL(`/dashboard?date=${tomorrow}`);
  await expect(page.getByRole("region", { name: "Sam" }).getByText("Phone Client")).toBeVisible();

  await page.getByRole("link", { name: /Phone Client/ }).click();
  await page.getByRole("link", { name: "Move" }).click();
  await page.getByLabel("Barber").selectOption({ label: "Jo" });
  await page.getByRole("button", { name: "Show times" }).click();
  await expect(page).toHaveURL(/barber=/);
  await page.getByRole("link", { name: dayName }).click();
  await expect(page).toHaveURL(/date=/);
  await expectAccessible(page);
  await page.getByRole("link", { name: "14:15" }).click();
  await page.getByRole("button", { name: "Move booking" }).click();
  await expect(page.getByText(`${dayName}, 14:15`)).toBeVisible();
  await expect(page.getByText("Jo", { exact: true })).toBeVisible();
  await expectAccessible(page);

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Cancel booking" }).click();
  await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel booking" })).toHaveCount(0);
  expect((await bookings())[0]).toMatchObject({ status: "cancelled", cancelled_by: "staff", source: "staff" });
});
