import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { chatIsOpen, openChat } from "@/ai/chat";
import { claude } from "@/ai/claude";
import { CHAT_COOKIE } from "./chat/cookie";
import { ChatRoom } from "./chat/chat-room";
import { requireShop } from "./shop";

/** The chat. Without a key or budget for the AI, it is the booking form instead. */
export default async function ShopPage({ params }: PageProps<"/s/[shopSlug]">) {
  const shop = await requireShop((await params).shopSlug);
  const now = new Date();
  const [view, open] = await Promise.all([
    openChat(shop.id, (await cookies()).get(CHAT_COOKIE)?.value, now), chatIsOpen(claude(), shop.id, now),
  ]);
  // Someone talking to a person can carry on whatever the AI is doing.
  if (!open && !view?.paused) redirect(`/s/${encodeURIComponent(shop.slug)}/book`);
  return <ChatRoom slug={shop.slug} shopName={shop.name} firstView={view} />;
}
