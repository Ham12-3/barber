import { z } from "zod";
import { TEMPLATES, templateId, type TemplateName } from "../src/core/whatsapp";
import { GRAPH, templateRequest } from "../src/messaging/whatsapp";
import { options, run, setting } from "./tools";

/** Sends our message templates to Meta for approval, and shows how each stands. Safe to repeat. */

const { get, positionals } = options(
  ["account"], "pnpm whatsapp:templates --account <WhatsApp Business Account ID> [send]",
);

const listed = z.object({ data: z.array(z.object({ name: z.string(), status: z.string(), category: z.string(), language: z.string() })) });
const refused = z.object({ error: z.object({ code: z.number(), error_user_msg: z.string().optional(), message: z.string().optional() }) });

await run(async () => {
  const account = get("account");
  if (!/^\d{5,30}$/.test(account)) throw new Error("The account id is a long number.");
  const site = setting("APP_URL");
  if (!site.startsWith("https://")) throw new Error("APP_URL must be the real https address, because it is part of every template.");
  const address = `${GRAPH}/${account}/message_templates`;
  const call = async (url: string, body?: object) => {
    const response = await fetch(url, {
      method: body ? "POST" : "GET", body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${setting("WHATSAPP_ACCESS_TOKEN")}`, "Content-Type": "application/json" },
    });
    const answer: unknown = await response.json();
    if (response.ok) return answer;
    const problem = refused.safeParse(answer);
    throw new Error(problem.success
      ? `Meta said no (${problem.data.error.code}): ${problem.data.error.error_user_msg ?? problem.data.error.message ?? ""}` : `Meta answered ${response.status}`);
  };
  const { data } = listed.parse(await call(`${address}?fields=name,status,category,language&limit=200`));
  for (const name of Object.keys(TEMPLATES) as TemplateName[]) {
    const id = templateId(name);
    const known = data.find((row) => row.name === id && row.language === "en_GB");
    if (known) {
      const dearer = known.category !== TEMPLATES[name].category.toUpperCase() ? ` (Meta counts it as ${known.category}, which has its own price)` : "";
      console.log(`${id}: ${known.status}${dearer}`);
    } else if (positionals.includes("send")) {
      await call(address, templateRequest(name, site));
      console.log(`${id}: sent for approval`);
    } else {
      console.log(`${id}: not sent yet. Add "send" to the command to send it.`);
    }
  }
});
