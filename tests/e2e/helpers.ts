import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";

const setting = (name: string) => process.env[name] ?? "";
for (const name of ["LOCAL_ADMIN_DATABASE_URL", "SUPABASE_URL"]) {
  if (!["127.0.0.1", "localhost"].includes(URL.parse(setting(name))?.hostname ?? "")) {
    throw new Error("Browser tests only run against a local database.");
  }
}

export const password = setting("SEED_STAFF_PASSWORD");

export async function signIn(page: Page, email: string, secret = password) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(secret);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((item) => `${item.id}: ${item.nodes.map((node) => node.target).join(", ")}`)).toEqual([]);
}

/** An empty shop with one owner, as it is on the day it joins. */
export async function createEmptyShop() {
  const sql = postgres(setting("LOCAL_ADMIN_DATABASE_URL"), { max: 1 });
  const auth = createClient(setting("SUPABASE_URL"), setting("SUPABASE_SECRET_KEY"), { auth: { persistSession: false } });
  const id = randomUUID();
  const email = `owner-${id}@example.com`;
  const { data, error } = await auth.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  await sql`insert into app.shops ${sql({ id, slug: `test-${id}`, name: "Test Shop" })}`;
  await sql`insert into app.shop_members ${sql({ shop_id: id, user_id: data.user.id, role: "owner" })}`;
  return {
    id, email, sql,
    async remove() {
      const users = await sql<{ user_id: string }[]>`select user_id from app.shop_members where shop_id = ${id}`;
      await sql`delete from app.shops where id = ${id}`;
      await sql`delete from auth.users where id in ${sql(users.map((user) => user.user_id))}`;
      await sql.end();
    },
  };
}

/** The path of the link in the newest email to this address, from local Mailpit. */
export async function emailedLink(email: string, subject: string): Promise<string> {
  const mail = "http://127.0.0.1:54324/api/v1";
  let link = "";
  await expect(async () => {
    const found = await fetch(`${mail}/search?query=${encodeURIComponent(`to:${email} subject:"${subject}"`)}`);
    const { messages } = (await found.json()) as { messages: { ID: string }[] };
    const newest = messages[0];
    expect(newest).toBeDefined();
    const { HTML } = (await (await fetch(`${mail}/message/${newest?.ID}`)).json()) as { HTML: string };
    const url = new URL((/href="([^"]+)"/.exec(HTML)?.[1] ?? "").replaceAll("&amp;", "&"));
    expect(url.origin).toBe("http://localhost:3000");
    link = url.pathname + url.search;
  }).toPass({ timeout: 10_000 });
  return link;
}
