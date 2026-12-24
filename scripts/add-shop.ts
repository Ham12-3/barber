import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { adminDatabase, options, run, setting } from "./tools";

/** Adds a shop and emails its owner a link to choose a password. */

const { local, get } = options(
  ["name", "slug", "address", "owner"],
  'pnpm shop:add --name "Shop name" --slug shop-name --address "1 High Street, London" --owner owner@shop.co.uk [--local]',
);

await run(async () => {
  const shop = z.object({
    name: z.string().min(1).max(120), address: z.string().min(1).max(300), owner: z.email().toLowerCase(),
    slug: z.string().max(60).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "The slug can only have small letters, numbers and single dashes"),
  }).safeParse({ name: get("name"), slug: get("slug"), address: get("address"), owner: get("owner") });
  if (!shop.success) throw new Error(shop.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("\n"));
  const { owner, ...details } = shop.data;

  const sql = adminDatabase(local);
  const { admin } = createClient(setting("SUPABASE_URL"), setting("SUPABASE_SECRET_KEY"), { auth: { persistSession: false } }).auth;
  let invited: string | undefined;
  try {
    await sql.begin(async (tx) => {
      const id = randomUUID();
      const added = await tx`insert into app.shops ${tx({ id, ...details })} on conflict (slug) do nothing returning id`;
      if (added.length === 0) throw new Error("Another shop already uses that slug.");
      const { data, error } = await admin.inviteUserByEmail(owner);
      if (error) throw new Error(`The owner could not be invited (${error.code ?? error.status}). Nothing was added.`);
      invited = data.user.id;
      await tx`insert into app.shop_members ${tx({ shop_id: id, user_id: invited, role: "owner", barber_id: null })}`;
    });
  } catch (error) {
    // The shop was not saved, so its owner's login must not stay behind.
    if (invited) await admin.deleteUser(invited);
    throw error;
  } finally {
    await sql.end();
  }
  console.log(`Added. The owner has been emailed a link that lasts an hour.\nClients will book at ${setting("APP_URL")}/s/${details.slug}`);
});
