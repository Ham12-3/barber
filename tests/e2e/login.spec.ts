import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Uses the sample shop from "pnpm db:reset".
const password = process.env.SEED_STAFF_PASSWORD ?? "";

async function signIn(page: Page, who: string, secret = password) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`${who}@example.com`);
  await page.getByLabel("Password").fill(secret);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((item) => `${item.id}: ${item.nodes.map((node) => node.target).join(", ")}`)).toEqual([]);
}

test("an owner sees every barber", async ({ page }) => {
  await signIn(page, "owner");
  await expect(page).toHaveURL("/dashboard");
  for (const name of ["Marcus", "Yusuf", "Dani"]) {
    await expect(page.getByRole("heading", { name })).toBeVisible();
  }
  await expectAccessible(page);
});

test("a barber sees only their own day", async ({ page }) => {
  await signIn(page, "marcus");
  await expect(page).toHaveURL("/today");
  await expect(page.getByRole("heading", { name: "Your day" })).toBeVisible();
  await expect(page.getByText("Yusuf")).toHaveCount(0);
  await expect(page.getByText("@example.com")).toHaveCount(0);
  await expectAccessible(page);

  await page.goto("/dashboard");
  await expect(page).toHaveURL("/today");
});

test("wrong details give the same answer for known and unknown emails", async ({ page }) => {
  const messages: (string | null)[] = [];
  for (const who of ["owner", "nobody-here"]) {
    await signIn(page, who, "not-the-password");
    const alert = page.locator("#login-error");
    await expect(alert).toBeVisible();
    messages.push(await alert.textContent());
    await expect(page.getByLabel("Email")).toHaveValue(`${who}@example.com`);
  }
  expect(messages[0]).toBe(messages[1]);
  await expectAccessible(page);
});

test("staff pages need a login", async ({ page }) => {
  for (const path of ["/today", "/dashboard", "/"]) {
    await page.goto(path);
    await expect(page).toHaveURL("/login");
  }
});

test("a forged login cookie is refused", async ({ page, context }) => {
  await signIn(page, "owner");
  await expect(page).toHaveURL("/dashboard");
  const cookies = (await context.cookies()).filter((cookie) => cookie.name.startsWith("sb-"));
  expect(cookies.length).toBeGreaterThan(0);
  expect(cookies.every((cookie) => cookie.httpOnly && cookie.sameSite === "Lax")).toBe(true);

  const [name, joined] = [cookies[0]!.name.replace(/\.\d+$/, ""), cookies.sort((a, b) => a.name.localeCompare(b.name)).map((c) => c.value).join("")];
  const session = JSON.parse(Buffer.from(joined.replace(/^base64-/, ""), "base64url").toString());
  const [head, body] = session.access_token.split(".");
  session.access_token = `${head}.${body}.${"A".repeat(86)}`;
  session.refresh_token = "forged";
  await context.clearCookies();
  await context.addCookies([{
    name, value: `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`, url: page.url(),
  }]);
  await page.goto("/dashboard");
  await expect(page).toHaveURL("/login");
});

test("signing out ends the session", async ({ page }) => {
  await signIn(page, "dani");
  await expect(page).toHaveURL("/today");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/login");
  await page.goto("/today");
  await expect(page).toHaveURL("/login");
});
