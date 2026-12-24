import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enterCode, sendMessage } from "@/ai/chat";
import { pool } from "@/db/connection";
import { startConversation } from "@/services/conversations";
import { checkCode, requestCode } from "@/services/identity";
import { browser, later, now, outbox, say, scripted, call } from "./chat-helpers";
import { admin, createShop, type TestShop } from "./fixtures";

vi.mock("@/messaging", async () => (await import("./chat-helpers")).fakeMessaging);

let shop: TestShop;
let conversationId: string;
beforeEach(async () => {
  shop = await createShop();
  conversationId = (await startConversation(shop.id, now)).id;
  outbox.sent.length = 0;
  outbox.broken = false;
});
afterEach(() => shop.remove());
afterAll(async () => { await Promise.all([admin.end(), pool().end()]); });

async function ask(email = "client@example.com", { when = now, conversation = conversationId, where = shop } = {}) {
  const work: Promise<void>[] = [];
  const result = await requestCode(
    where.id, { conversationId: conversation, email, address: randomUUID() }, when, (task) => { work.push(task()); });
  // The answer comes before anyone looks the email up, so timing says nothing.
  const sentBefore = outbox.sent.length;
  await Promise.all(work);
  return { result, sentBefore };
}
const newestCode = () => /\d{6}/.exec(outbox.sent.at(-1)?.body ?? "")?.[0] ?? "";
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");
const enter = (code: string, when = now, conversation = conversationId) =>
  checkCode(shop.id, { conversationId: conversation, code, address: randomUUID() }, when);
const verified = async () => {
  const [row] = await admin`select client_id, verified_until from app.conversations where id = ${conversationId}`;
  return row;
};
const NOBODY = { client_id: null, verified_until: null };
const WRONG = { ok: false, error: "wrong" };

describe("one-time codes", () => {
  it("prove who someone is, once", async () => {
    await ask();
    expect(outbox.sent).toMatchObject([{ to: "client@example.com" }]);
    const code = newestCode();
    const [row] = await admin`select * from app.verification_codes where shop_id = ${shop.id}`;
    expect(JSON.stringify(row)).not.toContain(code);
    // The only copy is the email itself.
    expect(await admin`select 1 from app.outbound_messages where shop_id = ${shop.id}`).toHaveLength(0);

    expect(await enter(code)).toEqual({ ok: true });
    expect(await verified()).toEqual({ client_id: shop.client, verified_until: later(30) });
    expect(await enter(code)).toEqual(WRONG);
  });

  it("answer the same for an unknown email, and send nothing", async () => {
    const known = await ask();
    const unknown = await ask("nobody@example.com");
    expect(unknown.result).toEqual(known.result);
    expect([known.sentBefore, unknown.sentBefore]).toEqual([0, 1]);
    expect(outbox.sent).toHaveLength(1);
    const elsewhere = (await startConversation(shop.id, now)).id;
    await ask("nobody@example.com", { conversation: elsewhere });
    expect(await enter("123456", now, elsewhere)).toEqual(WRONG);
  });

  it("hide it when the email cannot be sent", async () => {
    outbox.broken = true;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await ask()).result).toEqual({ ok: true });
    // The log holds an id and nothing about the person or the code.
    expect(quiet.mock.calls).toEqual([["A code was not sent", { conversation: conversationId, error: "Error" }]]);
    quiet.mockRestore();
  });

  it("stop working after 10 minutes", async () => {
    await ask();
    expect(await enter(newestCode(), later(10))).toEqual(WRONG);
    expect(await verified()).toEqual(NOBODY);
  });

  it("allow 5 attempts, then not even the right code works", async () => {
    await ask();
    const code = newestCode();
    for (let attempt = 0; attempt < 5; attempt += 1) expect(await enter(wrong(code))).toEqual(WRONG);
    expect(await enter(code)).toEqual(WRONG);
    expect(await verified()).toEqual(NOBODY);
  });

  it("count attempts made at the same moment", async () => {
    await ask();
    const code = newestCode();
    await Promise.all(Array.from({ length: 12 }, () => enter(wrong(code))));
    const [row] = await admin`select attempts from app.verification_codes where shop_id = ${shop.id}`;
    expect(row?.attempts).toBe(5);
    expect(await enter(code)).toEqual(WRONG);
  });

  it("work once even when sent twice at the same moment", async () => {
    await ask();
    const code = newestCode();
    const results = await Promise.all([enter(code), enter(code), enter(code)]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
  });

  it("are replaced by a newer one", async () => {
    await ask();
    const old = newestCode();
    await ask(undefined, { when: later(1) });
    expect(await enter(old, later(1))).toEqual(WRONG);
    expect(await enter(newestCode(), later(1))).toEqual({ ok: true });
  });

  it("only work in the chat and shop that asked", async () => {
    await ask();
    const code = newestCode();
    const elsewhere = (await startConversation(shop.id, now)).id;
    expect(await enter(code, now, elsewhere)).toEqual(WRONG);
    const other = await createShop();
    expect(await checkCode(other.id, { conversationId, code, address: "a" }, now)).toEqual(WRONG);
    await other.remove();
    expect(await verified()).toEqual(NOBODY);
  });

  it("are limited for each email, whether or not it is known", async () => {
    for (const email of ["client@example.com", "nobody@example.com"]) {
      const results = [];
      for (let count = 0; count < 4; count += 1) {
        const conversation = (await startConversation(shop.id, now)).id;
        results.push((await ask(email, { conversation })).result.ok);
      }
      expect(results).toEqual([true, true, true, false]);
    }
    expect(outbox.sent).toHaveLength(3);
  });
});

it("the AI never sees the code or learns if the email is known", async () => {
  const { visitor, settled } = browser(shop);
  const seen: string[] = [];
  for (const email of ["client@example.com", "nobody@example.com"]) {
    const script = scripted([call("request_verification", { email })], (results) => {
      seen.push(JSON.stringify(results));
      return say("If that email matches a client, a code is on its way.");
    });
    const result = await sendMessage(script.ask, { ...visitor, token: undefined }, "Change my booking");
    if (!result.ok) throw new Error(result.error);
    expect(result.view.messages.at(-1)?.cards).toEqual([{ kind: "code" }]);
    await settled();
    if (email.startsWith("client")) {
      const code = newestCode();
      const mine = { ...visitor, token: result.newToken };
      expect(await enterCode(mine, wrong(code))).toEqual({ ok: false, error: "wrong_code" });
      const right = await enterCode(mine, code);
      expect(right).toMatchObject({ ok: true, view: { verified: true } });
      const next = scripted(say("Thanks"));
      await sendMessage(next.ask, mine, "I've entered my code");
      expect(JSON.stringify(next.requests)).not.toContain(code);
      expect(JSON.parse(String(next.requests[0]?.messages.at(-1)?.content)).client_verified).toBe(true);
    } else {
      expect(await enterCode({ ...visitor, token: result.newToken }, "123456")).toEqual({ ok: false, error: "wrong_code" });
    }
  }
  expect(seen[0]).toBe(seen[1]);
});
