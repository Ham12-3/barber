import { defineConfig, devices } from "@playwright/test";

process.loadEnvFile(".env.local");

// Runs the production build on its own port, so it can run beside "pnpm dev".
const port = 3100;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  reporter: "list",
  use: { baseURL: `http://localhost:${port}`, trace: "retain-on-failure" },
  projects: [{ name: "phone", use: { ...devices["Pixel 7"] } }],
  webServer: [
    {
      command: `pnpm build && pnpm start --port ${port}`,
      url: `http://localhost:${port}/login`,
      timeout: 120_000,
      // Empty, so browser tests can never spend money on the real AI.
      env: { ANTHROPIC_API_KEY: "" },
    },
    { command: "pnpm exec tsx tests/e2e/fake-claude.ts", url: `http://localhost:${port + 1}`, env: { PORT: String(port + 1) } },
    {
      // The same build again, with a stand-in for the AI switched on.
      command: `until curl -sf http://localhost:${port}/login > /dev/null; do sleep 1; done; pnpm start --port ${port + 2}`,
      url: `http://localhost:${port + 2}/login`,
      timeout: 150_000,
      env: { ANTHROPIC_API_KEY: "not-a-real-key", ANTHROPIC_BASE_URL: `http://localhost:${port + 1}` },
    },
  ],
});
