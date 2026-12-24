import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, bookingRow, BROKEN_CHECK, createShop, failure, OVERLAP, type TestShop } from "./fixtures";

let shop: TestShop;
beforeAll(async () => { shop = await createShop(); });
afterAll(async () => { await shop.remove(); await admin.end(); });

const insert = (table: string, row: Record<string, unknown>) =>
  failure(() => admin`insert into app.${admin(table)} ${admin({ shop_id: shop.id, ...row })}`);

describe("results can only be claimed when traceable", () => {
  it.each(["ai", "waitlist", "winback"])("refuses %s credit without its cause", async (credited_to) => {
    const error = await insert("bookings", bookingRow(shop, "09:00", "09:30", { credited_to }));
    expect(error).toMatchObject({ code: BROKEN_CHECK, constraint: "bookings_credit_is_traceable" });
  });
});

describe("win-back messages", () => {
  const send = (sentAt: string) =>
    insert("winback_messages", {
      client_id: shop.client, draft: "Hi", final_text: "Hi", status: "sent",
      approved_at: new Date(sentAt), approved_by: shop.owner, sent_at: new Date(sentAt),
    });

  it("allows one per client every 30 days", async () => {
    expect(await send("2030-01-01T12:00:00Z")).toBeNull();
    expect((await send("2030-01-31T11:59:00Z"))?.code).toBe(OVERLAP);
    expect(await send("2030-01-31T12:00:00Z")).toBeNull();
  });

  it("cannot be sent without approval", async () => {
    const error = await insert("winback_messages", {
      client_id: shop.client, draft: "Hi", final_text: "Hi", status: "sent", sent_at: new Date("2029-01-01"),
    });
    expect(error?.code).toBe(BROKEN_CHECK);
  });
});

describe("one-time codes", () => {
  it("cannot last over 10 minutes or allow more than 5 attempts", async () => {
    const conversation = randomUUID();
    expect(await insert("conversations", { id: conversation, session_token_hash: randomUUID() })).toBeNull();
    const code = { conversation_id: conversation, client_id: shop.client, code_hash: "x" };
    const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000);
    expect((await insert("verification_codes", { ...code, expires_at: inMinutes(11) }))?.code).toBe(BROKEN_CHECK);
    expect((await insert("verification_codes", { ...code, expires_at: inMinutes(5), attempts: 6 }))?.code).toBe(BROKEN_CHECK);
    expect(await insert("verification_codes", { ...code, expires_at: inMinutes(5) })).toBeNull();
  });
});

describe("clients", () => {
  it("stores emails one way only, once per shop", async () => {
    expect((await insert("clients", { name: "A", email: "Mixed@Example.com" }))?.code).toBe(BROKEN_CHECK);
    expect((await insert("clients", { name: "A", email: " space@example.com" }))?.code).toBe(BROKEN_CHECK);
    expect((await insert("clients", { name: "A", email: "client@example.com" }))?.code).toBe("23505");
  });

  it("lets two shops share a client's email without linking them", async () => {
    const other = await createShop(); // also has client@example.com
    expect(other.client).not.toBe(shop.client);
    await other.remove();
  });
});

describe("staff", () => {
  it("refuses a barber login that is not tied to a barber", async () => {
    expect((await insert("shop_members", { user_id: shop.owner, role: "barber" }))?.code).toBe(BROKEN_CHECK);
  });
});

describe("handover", () => {
  it("cannot leave the AI switched on", async () => {
    const error = await insert("conversations", { session_token_hash: randomUUID(), handover_at: new Date() });
    expect(error?.code).toBe(BROKEN_CHECK);
  });
});
