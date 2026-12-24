import "server-only";
import { claude } from "@/ai/claude";
import { answerOverdue } from "@/ai/whatsapp";
import { listShopIds } from "@/db/context";
import { env } from "@/env";
import { runJobs } from "@/services/jobs";

/** Everything the schedule does. Unanswered WhatsApp messages go first, so their replies are sent in the same run. */
export async function runAllJobs(clock: () => Date) {
  if (env.whatsapp) {
    const work: Promise<void>[] = [];
    for (const shopId of await listShopIds()) {
      await answerOverdue(claude(), shopId, clock, (task) => { work.push(task()); });
    }
    await Promise.allSettled(work);
  }
  return runJobs(clock());
}
