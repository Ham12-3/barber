import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Integration tests need the local database settings; unit tests do not.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const shared = {
  resolve: {
    alias: {
      "@": local("./src"),
      // This package only exists to fail a browser build, so tests skip it.
      "server-only": local("./tests/empty.ts"),
    },
  },
};

export default defineConfig({
  test: {
    projects: [
      { ...shared, test: { name: "unit", include: ["tests/unit/**/*.test.ts"] } },
      {
        ...shared,
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
        },
      },
      // These call the real AI and cost money, so a plain "vitest" leaves them out.
      ...(process.env.LIVE_AI === "yes" ? [{
        ...shared,
        test: {
          name: "conversations", include: ["tests/conversations/**/*.test.ts"],
          testTimeout: 180_000, hookTimeout: 30_000, maxWorkers: 3,
        },
      }] : []),
    ],
  },
});
