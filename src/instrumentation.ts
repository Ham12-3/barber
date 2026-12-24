/** Under "pnpm dev" there is no Vercel Cron, so the server runs the job itself. */
export async function register() {
  if (process.env.NODE_ENV !== "development" || process.env.NEXT_RUNTIME !== "nodejs") return;
  const { isLocal } = await import("@/env");
  if (!isLocal) return;
  const { runAllJobs } = await import("@/app/all-jobs");
  setInterval(() => {
    runAllJobs(() => new Date()).catch((error: unknown) => {
      console.error("The jobs did not run", { error: error instanceof Error ? error.name : "unknown" });
    });
  }, 15_000);
}
