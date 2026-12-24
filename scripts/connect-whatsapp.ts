import { adminDatabase, options, run } from "./tools";

/** Connects a shop's WhatsApp number, or changes the one it has. */

const { local, get } = options(
  ["shop", "number-id", "number"],
  "pnpm whatsapp:connect --shop shop-name --number-id 123456789012345 --number +442079460000 [--local]",
);

await run(async () => {
  const id = get("number-id");
  const number = get("number").replaceAll(" ", "");
  if (!/^\d{5,30}$/.test(id)) throw new Error("The number id is the long number Meta shows as “Phone number ID”.");
  if (!/^\+\d{7,15}$/.test(number)) throw new Error("Write the number like +442079460000.");
  const sql = adminDatabase(local);
  try {
    const [taken] = await sql`
      select 1 from app.whatsapp_numbers w join app.shops s on s.id = w.shop_id
      where w.phone_number_id = ${id} and s.slug <> ${get("shop")}`;
    if (taken) throw new Error("Another shop already uses that number.");
    const saved = await sql`
      insert into app.whatsapp_numbers (shop_id, phone_number_id, display_number)
      select id, ${id}, ${number} from app.shops where slug = ${get("shop")}
      on conflict (shop_id) do update set phone_number_id = excluded.phone_number_id, display_number = excluded.display_number
      returning id`;
    if (saved.length === 0) throw new Error("There is no shop with that slug.");
    console.log("Connected. Send it a WhatsApp message to try it.");
  } finally {
    await sql.end();
  }
});
