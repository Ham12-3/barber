import { createHmac, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { createEmptyShop, expectAccessible, signIn } from "./helpers";

// This server has a stand-in for the AI. See fake-claude.ts.
test.use({ baseURL: "http://localhost:3102" });

let shop: Awaited<ReturnType<typeof createEmptyShop>>;
const numberId = () => String(parseInt(shop.id.slice(0, 8), 16) + 10_000_000_000);
test.beforeEach(async () => {
  shop = await createEmptyShop();
  await shop.open("Sam");
  await shop.sql`insert into app.whatsapp_numbers ${shop.sql({
    shop_id: shop.id, phone_number_id: numberId(), display_number: "+442079460000",
  })}`;
});
test.afterEach(() => shop.remove());

/** Posts what Meta would post, signed with the local example secret. */
async function message(request: APIRequestContext, text: string, secret = process.env.WHATSAPP_APP_SECRET ?? "") {
  const data = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "0", changes: [{ field: "messages", value: {
      metadata: { phone_number_id: numberId() },
      messages: [{
        id: `wamid.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text",
        from: "447700900001", from_user_id: "GB.1", text: { body: text },
      }],
    } }] }],
  });
  const response = await request.post("/api/webhooks/whatsapp", {
    data: Buffer.from(data), headers: {
      "content-type": "application/json",
      "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(data).digest("hex")}`,
    },
  });
  return response.status();
}

/** Waits for a reply holding these words, from the fake provider's file. */
async function reply(words: string) {
  await expect(async () => {
    const lines = (await readFile(".dev-inbox.jsonl", "utf8")).split("\n")
      .filter((line) => line.includes(shop.id) && line.includes('"channel":"whatsapp"'));
    expect(lines.some((line) => line.includes(words))).toBe(true);
  }).toPass({ timeout: 10_000 });
}

test("a client books on WhatsApp, and the owner can take over", async ({ request, page }) => {
  expect(await message(request, "Haircut tomorrow at 10 please")).toBe(200);
  await reply("Not booked yet");
  expect(await message(request, "Yes, book it")).toBe(200);
  await reply("See, move or cancel it");
  expect(await shop.sql`select source, status from app.bookings where shop_id = ${shop.id}`).toEqual([{ source: "ai", status: "confirmed" }]);

  expect(await message(request, "Can I speak to a person?")).toBe(200);
  await expect(async () => {
    expect(await shop.sql`select 1 from app.conversations where shop_id = ${shop.id} and ai_paused`).toHaveLength(1);
  }).toPass({ timeout: 10_000 });
  await signIn(page, shop.email);
  await expect(page).toHaveURL("/dashboard");
  await page.goto("/inbox");
  await expect(page.getByText("WhatsApp.")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: /Alex Test/ }).click();
  await page.getByLabel("Reply to the client").fill("Hi, it's Sam. How can I help?");
  await page.getByRole("button", { name: "Send reply" }).click();
  await reply("it's Sam");

  // A day later WhatsApp no longer allows an ordinary reply.
  await shop.sql`update app.conversations set last_client_at = now() - interval '25 hours' where shop_id = ${shop.id}`;
  await page.reload();
  await expect(page.getByText("WhatsApp only allows a reply within 24 hours")).toBeVisible();
  await expect(page.getByLabel("Reply to the client")).toHaveCount(0);
  await expectAccessible(page);

  await page.goto("/settings/shop");
  await expect(page.getByRole("link", { name: "+442079460000" })).toBeVisible();
  await expectAccessible(page);
});

test("a fake WhatsApp message is refused", async ({ request }) => {
  expect(await message(request, "Haircut tomorrow at 10 please", "not the secret")).toBe(401);
  expect(await shop.sql`select 1 from app.conversations where shop_id = ${shop.id}`).toHaveLength(0);
});

test("every page is protected, and works with the protection on", async ({ page, request }) => {
  const blocked: string[] = [];
  page.on("console", (line) => { if (/Content Security Policy/i.test(line.text())) blocked.push(line.text()); });
  for (const path of [`/s/${shop.slug}`, `/s/${shop.slug}/book`, "/login"]) {
    const response = await page.goto(path);
    const headers = response?.headers() ?? {};
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers).not.toHaveProperty("x-powered-by");
  }
  expect(blocked).toEqual([]);
  // It shows one-time codes, so a built app must not have it.
  expect((await request.get("/dev/inbox")).status()).toBe(404);
  expect((await request.get("/api/jobs/tick")).status()).toBe(401);
});
