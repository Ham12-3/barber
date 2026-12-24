import { timingSafeEqual } from "node:crypto";
import { runAllJobs } from "@/app/all-jobs";
import { env } from "@/env";
import { keyedHash } from "@/services/secrets";

export const maxDuration = 120;

/** Called every minute by Vercel Cron, which sends the secret. Safe to call twice. */
export async function GET(request: Request) {
  const same = timingSafeEqual(
    keyedHash("cron", request.headers.get("authorization") ?? ""), keyedHash("cron", `Bearer ${env.CRON_SECRET}`));
  if (!same) return new Response("Unauthorized", { status: 401 });
  const result = await runAllJobs(() => new Date());
  return Response.json(result, { status: result.failed > 0 ? 500 : 200, headers: { "Cache-Control": "no-store" } });
}
