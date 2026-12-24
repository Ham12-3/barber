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
  const check = () => new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  // A button fades back in after saving. Judge the colours it settles on.
  await page.evaluate(async () => {
    const fades = document.getAnimations().filter((item) => Number.isFinite(item.effect?.getComputedTiming().endTime));
    await Promise.allSettled(fades.map((item) => item.finished));
  });
  let { violations } = await check();
  if (violations.some((item) => item.id === "document-title")) {
    // Next.js swaps the title a moment after the page. One that never comes still fails.
    await expect(page).toHaveTitle(/\S/);
    ({ violations } = await check());
  }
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
    id, email, sql, slug: `test-${id}`,
    /** A 30 minute, £22 haircut and these barbers, working 09:00 to 17:00 every day. */
    async open(...names: string[]) {
      const [service] = await sql<{ id: string }[]>`insert into app.services ${sql({
        shop_id: id, name: "Haircut", duration_minutes: 30, price_pence: 2200,
      })} returning id`;
      const barbers = await sql<{ id: string }[]>`insert into app.barbers ${sql(
        names.map((display_name, sort_order) => ({ shop_id: id, display_name, sort_order })),
      )} returning id`;
      await sql`insert into app.barber_services (shop_id, barber_id, service_id)
        select shop_id, id, ${service!.id} from app.barbers where shop_id = ${id}`;
      await sql`insert into app.working_hours (shop_id, barber_id, weekday, kind, start_time, end_time)
        select shop_id, id, day, 'work', '09:00', '17:00' from app.barbers, generate_series(1, 7) as day
        where shop_id = ${id}`;
      return { service: service!.id, barbers: barbers.map((barber) => barber.id) };
    },
    async addBarberLogin(barberId: string) {
      const login = `barber-${id}@example.com`;
      const made = await auth.auth.admin.createUser({ email: login, password, email_confirm: true });
      if (made.error) throw made.error;
      await sql`insert into app.shop_members ${sql({ shop_id: id, user_id: made.data.user.id, role: "barber", barber_id: barberId })}`;
      return login;
    },
    async remove() {
      const users = await sql<{ user_id: string }[]>`select user_id from app.shop_members where shop_id = ${id}`;
      // Emails may still be going out for this shop. The app itself never deletes one.
      await expect(async () => { await sql`delete from app.shops where id = ${id}`; }).toPass({ timeout: 10_000 });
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
