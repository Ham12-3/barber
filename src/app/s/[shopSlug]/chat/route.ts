import { cookies } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import { workSoon } from "@/app/soon";
import { askForPerson, enterCode, openChat, sendMessage, type ChatResult, type Visitor } from "@/ai/chat";
import { claude } from "@/ai/claude";
import { LONGEST_MESSAGE, type ChatProblem } from "@/core/chat";
import { findPublicShop } from "@/services/public-shop";
import { visitorAddress } from "@/auth/visitor-address";
import { CHAT_COOKIE, chatCookie } from "./cookie";

/** Room for the AI to look things up before it answers. */
export const maxDuration = 60;

const request = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message"), text: z.string().trim().min(1).max(LONGEST_MESSAGE) }),
  z.object({ type: z.literal("code"), code: z.string().regex(/^\d{6}$/) }),
  z.object({ type: z.literal("person") }),
  z.object({ type: z.literal("new") }),
]);

const statuses: Record<ChatProblem, number> = { too_many: 429, busy: 409, closed: 503, no_chat: 404, wrong_code: 422 };
const noStore = { "Cache-Control": "no-store" };

export async function GET(_: Request, { params }: RouteContext<"/s/[shopSlug]/chat">) {
  const shop = await findPublicShop((await params).shopSlug);
  if (!shop) return Response.json({ error: "no_chat" }, { status: 404 });
  const view = await openChat(shop.id, (await cookies()).get(CHAT_COOKIE)?.value, new Date());
  return Response.json({ view }, { headers: noStore });
}

export async function POST(incoming: Request, { params }: RouteContext<"/s/[shopSlug]/chat">) {
  // Another site's form cannot send JSON, so it cannot write in someone's chat.
  if (incoming.headers.get("content-type") !== "application/json") {
    return Response.json({ error: "invalid" }, { status: 415 });
  }
  const shop = await findPublicShop((await params).shopSlug);
  if (!shop) return Response.json({ error: "no_chat" }, { status: 404 });
  const input = request.safeParse(await incoming.json().catch(() => null));
  if (!input.success) return Response.json({ error: "invalid" }, { status: 400 });

  const jar = await cookies();
  const visitor: Visitor = {
    shop, token: jar.get(CHAT_COOKIE)?.value, address: await visitorAddress(), now: new Date(), later: after,
  };
  let result: ChatResult;
  switch (input.data.type) {
    case "message": result = await sendMessage(claude(), visitor, input.data.text); break;
    case "code": result = await enterCode(visitor, input.data.code); break;
    case "person": result = await askForPerson(visitor); break;
    case "new":
      jar.set(CHAT_COOKIE, "", { ...chatCookie(shop.slug), maxAge: 0 });
      return Response.json({ view: null }, { headers: noStore });
  }
  if (!result.ok) return Response.json({ error: result.error }, { status: statuses[result.error], headers: noStore });
  workSoon(shop.id);
  if (result.newToken) jar.set(CHAT_COOKIE, result.newToken, chatCookie(shop.slug));
  return Response.json({ view: result.view }, { headers: noStore });
}
