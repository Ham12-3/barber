import { unsubscribe } from "@/services/consent";

/**
 * The unsubscribe button that email apps show themselves (RFC 8058). They send
 * a POST with no cookies. The answer never says whether the link was real.
 */
export async function POST(_: Request, { params }: RouteContext<"/api/unsubscribe/[token]">) {
  await unsubscribe((await params).token);
  return new Response(null, { status: 200 });
}

/** Someone opened the address instead. Opening a link never changes anything. */
export async function GET(_: Request, { params }: RouteContext<"/api/unsubscribe/[token]">) {
  const { token } = await params;
  return new Response(null, { status: 307, headers: { Location: `/unsubscribe/${encodeURIComponent(token)}` } });
}
