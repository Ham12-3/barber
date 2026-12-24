import { timingSafeEqual } from "node:crypto";
import { env } from "@/env";
import { runJobs } from "@/services/jobs";
import { keyedHash } from "@/services/secrets";

export const maxDuration = 60;

/** Called every minute by Vercel Cron, which sends the secret. Safe to call twice. */
export async function GET(request: Request) {
  const same = timingSafeEqual(
    keyedHash("cron", request.headers.get("authorization") ?? ""), keyedHash("cron", `Bearer ${env.CRON_SECRET}`));
  if (!same) return new Response("Unauthorized", { status: 401 });
  const result = await runJobs(new Date());
  return Response.json(result, { status: result.failed > 0 ? 500 : 200, headers: { "Cache-Control": "no-store" } });
}
