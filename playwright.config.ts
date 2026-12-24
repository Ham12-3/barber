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
  webServer: {
    command: `pnpm build && pnpm start --port ${port}`,
    url: `http://localhost:${port}/login`,
    timeout: 120_000,
  },
});
