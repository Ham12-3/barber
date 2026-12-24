import { expect, test, type Page } from "@playwright/test";
import { addDays, londonDate, weekdayOf } from "../../src/core/time";
import { WEEKDAYS } from "../../src/core/hours";
import { createEmptyShop, emailedLink, expectAccessible, signIn } from "./helpers";

type Shop = Awaited<ReturnType<typeof createEmptyShop>>;
let shop: Shop;
test.beforeEach(async () => { shop = await createEmptyShop(); });
test.afterEach(() => shop.remove());

const tomorrow = addDays(londonDate(new Date()), 1);
const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

async function addBarber(page: Page, name: string) {
  await page.goto("/settings/barbers");
  await page.getByLabel("Name clients will see").fill(name);
  await page.getByRole("button", { name: "Add barber" }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
}

test("an owner sets up a new shop and sees the right free times", async ({ page }) => {
  await signIn(page, shop.email);
  await expect(page).toHaveURL("/dashboard");
  await expect(page.getByText("No barbers have been added yet.")).toBeVisible();
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("link", { name: /Shop details/ }).click();
  await page.getByLabel("Shop name").fill("Fresh Fades");
  await page.getByLabel("Address").fill("1 Example Street");
  await page.getByLabel("Latest someone can book").selectOption("0");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(page.locator("header").getByText("Fresh Fades")).toBeVisible();
  await expect(page.getByLabel("Latest someone can book")).toHaveValue("0");
  await expectAccessible(page);

  // A mistake keeps what was typed and says what is wrong.
  await page.goto("/settings/services/new");
  await page.getByLabel("Name").fill("Skin fade");
  await page.getByLabel("Price (£)").fill("lots");
  await page.getByLabel("Minutes").fill("60");
  await page.getByRole("button", { name: "Add service" }).click();
  await expect(page.getByText("Enter a price such as 22 or 22.50.")).toBeVisible();
  await expect(page.getByLabel("Name")).toHaveValue("Skin fade");
  await expect(page.getByLabel("Price (£)")).toBeFocused();
  await expectAccessible(page);
  await page.getByLabel("Price (£)").fill("28.50");
  await page.getByRole("button", { name: "Add service" }).click();
  await expect(page).toHaveURL("/settings/services");
  await expect(page.getByText("£28.50")).toBeVisible();
  await expect(page.getByText("No barber offers this yet")).toBeVisible();
  await expectAccessible(page);

  await addBarber(page, "Sam");
  const hours = section(page, "Working hours");
  const day = WEEKDAYS[weekdayOf(tomorrow) - 1] ?? "";
  await hours.getByLabel(day, { exact: true }).check();
  await hours.getByLabel(`${day} start`).fill("10:00");
  await hours.getByLabel(`${day} finish`).fill("09:00");
  await hours.getByRole("button", { name: "Save hours" }).click();
  await expect(hours.getByText(`${day}: the finish must be after the start.`)).toBeVisible();
  await hours.getByLabel(`${day} finish`).fill("14:00");
  await hours.getByLabel(`${day} break start`).fill("12:00");
  await hours.getByLabel(`${day} break end`).fill("12:30");
  await hours.getByRole("button", { name: "Save hours" }).click();
  await expect(hours.getByText("Saved.")).toBeVisible();
  await expectAccessible(page);

  const services = section(page, "Services");
  await services.getByLabel("Skin fade: own price in pounds").fill("35");
  await services.getByRole("button", { name: "Save services" }).click();
  await expect(services.getByText("Saved.")).toBeVisible();

  const freeTimes = async () => {
    await page.goto(`/availability?from=${tomorrow}`);
    return page.locator("main time").allTextContents();
  };
  expect(await freeTimes()).toEqual(["10:00", "10:15", "10:30", "10:45", "11:00", "12:30", "12:45", "13:00"]);
  await expect(page.getByText("Sam, £35").first()).toBeVisible();
  await expectAccessible(page);

  // Part of a day off, then the whole shop shut, then open again.
  await page.goto("/settings/barbers");
  await page.getByRole("link", { name: /Sam/ }).click();
  const timeOff = section(page, "Time off");
  await timeOff.getByLabel("How long").selectOption("part");
  await timeOff.getByLabel("Day", { exact: true }).fill(tomorrow);
  await timeOff.getByLabel("From", { exact: true }).fill("10:00");
  await timeOff.getByLabel("To", { exact: true }).fill("12:45");
  await timeOff.getByRole("button", { name: "Add time off" }).click();
  await expect(timeOff.getByText("10:00 to 12:45")).toBeVisible();
  await expectAccessible(page);
  expect(await freeTimes()).toEqual(["12:45", "13:00"]);

  await page.goto("/settings/closures");
  await page.getByLabel("First day closed").fill(tomorrow);
  await page.getByLabel("Last day closed").fill(tomorrow);
  await page.getByRole("button", { name: "Close the shop" }).click();
  await expect(page.getByRole("button", { name: "Reopen" })).toBeVisible();
  await expectAccessible(page);
  expect(await freeTimes()).toEqual([]);
  await page.goto("/settings/closures");
  await page.getByRole("button", { name: "Reopen" }).click();
  await expect(page.getByText("No closed days coming up.")).toBeVisible();
  expect(await freeTimes()).toEqual(["12:45", "13:00"]);
});

test("time off over a booking is refused and says who is booked", async ({ page }) => {
  await signIn(page, shop.email);
  await expect(page).toHaveURL("/dashboard");
  await addBarber(page, "Sam");
  await shop.sql`
    with s as (insert into app.services (shop_id, name, duration_minutes, price_pence)
               values (${shop.id}, 'Cut', 30, 2000) returning id)
    insert into app.bookings (shop_id, barber_id, service_id, starts_at, ends_at, price_pence, name_on_booking, source)
    select ${shop.id}, b.id, s.id, (${tomorrow}::date + time '11:00') at time zone 'Europe/London',
           (${tomorrow}::date + time '11:30') at time zone 'Europe/London', 2000, 'Alex Test', 'staff'
    from s, app.barbers b where b.shop_id = ${shop.id}`;
  await page.goto("/settings/closures");
  await page.getByLabel("First day closed").fill(tomorrow);
  await page.getByLabel("Last day closed").fill(tomorrow);
  await page.getByRole("button", { name: "Close the shop" }).click();
  await expect(page.getByText(/11:00: Alex Test/)).toBeVisible();
  await expect(page.getByLabel("First day closed")).toHaveValue(tomorrow);
  await expect(page.getByText("No closed days coming up.")).toBeVisible();
});

test("a barber is invited, signs in, and loses access when removed", async ({ page, browser, baseURL }) => {
  const email = `barber-${shop.id}@example.com`;
  await signIn(page, shop.email);
  await expect(page).toHaveURL("/dashboard");
  await addBarber(page, "Sam");
  await page.getByLabel("Their email address").fill(email);
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText("Invited, but hasn't chosen a password yet")).toBeVisible();
  await expectAccessible(page);

  const phone = await browser.newContext({ baseURL });
  const barber = await phone.newPage();
  const link = await emailedLink(email, "Your ChairFull login");
  // Email scanners open links first. That must not use them up.
  await barber.goto(link);
  await barber.goto(link);
  await expectAccessible(barber);
  await barber.getByLabel("New password").fill("a-new-test-password");
  await barber.getByRole("button", { name: "Save and sign in" }).click();
  await expect(barber).toHaveURL("/today");
  for (const path of ["/settings", "/settings/shop", "/settings/services", "/settings/barbers", "/settings/closures", "/availability"]) {
    await barber.goto(path);
    await expect(barber).toHaveURL("/today");
  }
  await expect(barber.getByRole("link", { name: "Settings" })).toHaveCount(0);

  await page.reload();
  await expect(page.getByText("Can sign in")).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Remove login" }).click();
  await expect(page.getByLabel("Their email address")).toBeVisible();
  await barber.goto("/today");
  await expect(barber).toHaveURL("/no-shop");
  await barber.getByRole("button", { name: "Sign out" }).click();
  await expect(barber).toHaveURL("/login");
  await signIn(barber, email, "a-new-test-password");
  await expect(barber.getByText("That email and password don't match.")).toBeVisible();
  await phone.close();
});

test("a forgotten password is reset once, by email", async ({ page, browser, baseURL }) => {
  await signIn(page, shop.email);
  await expect(page).toHaveURL("/dashboard");

  const other = await (await browser.newContext({ baseURL })).newPage();
  const answers: string[] = [];
  for (const email of [`nobody-${shop.id}@example.com`, shop.email]) {
    await other.goto("/login");
    await other.getByRole("link", { name: "Forgotten your password?" }).click();
    await expect(other).toHaveURL("/forgot-password");
    await other.getByLabel("Email").fill(email);
    await other.getByRole("button", { name: "Send the link" }).click();
    const answer = other.getByText("If that email has a login");
    await expect(answer).toBeVisible();
    answers.push((await answer.textContent()) ?? "");
  }
  expect(answers[0]).toBe(answers[1]);
  await expectAccessible(other);

  const link = await emailedLink(shop.email, "Choose a new ChairFull password");
  await other.goto(link);
  await other.getByLabel("New password").fill("another-test-password");
  await other.getByRole("button", { name: "Save and sign in" }).click();
  await expect(other).toHaveURL("/dashboard");

  await other.getByRole("button", { name: "Sign out" }).click();
  await expect(other).toHaveURL("/login");
  await other.goto(link);
  await other.getByLabel("New password").fill("a-thief-tries-again");
  await other.getByRole("button", { name: "Save and sign in" }).click();
  await expect(other.getByText("This link has run out or has already been used.")).toBeVisible();
  await signIn(other, shop.email);
  await expect(other.getByText("That email and password don't match.")).toBeVisible();
  await signIn(other, shop.email, "another-test-password");
  await expect(other).toHaveURL("/dashboard");
});

test("a barber whose invitation ran out can still get in", async ({ page, browser, baseURL }) => {
  const email = `late-${shop.id}@example.com`;
  await signIn(page, shop.email);
  await expect(page).toHaveURL("/dashboard");
  await addBarber(page, "Sam");
  await page.getByLabel("Their email address").fill(email);
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText("Invited, but hasn't chosen a password yet")).toBeVisible();

  const barber = await (await browser.newContext({ baseURL })).newPage();
  await barber.goto("/forgot-password");
  await barber.getByLabel("Email").fill(email);
  await barber.getByRole("button", { name: "Send the link" }).click();
  await barber.goto(await emailedLink(email, "Choose a new ChairFull password"));
  await barber.getByLabel("New password").fill("a-new-test-password");
  await barber.getByRole("button", { name: "Save and sign in" }).click();
  await expect(barber).toHaveURL("/today");
  await page.reload();
  await expect(page.getByText("Can sign in")).toBeVisible();
});

test("a barber's address that doesn't exist says so", async ({ page }) => {
  await signIn(page, shop.email);
  await expect(page).toHaveURL("/dashboard");
  for (const id of ["not-an-id", "00000000-0000-4000-8000-000000000000"]) {
    await page.goto(`/settings/barbers/${id}`);
    await expect(page.getByRole("heading", { name: "We can't find that" })).toBeVisible();
  }
});
