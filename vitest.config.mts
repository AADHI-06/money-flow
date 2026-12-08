import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    alias: {
      // `server-only` throws outside the React Server Components bundler.
      // Stub it so server modules can be unit tested in Node.
      "server-only": fileURLToPath(
        new URL("./tests/stubs/server-only.ts", import.meta.url),
      ),
    },
  },
  oxc: {
    jsx: { runtime: "automatic" },
  },
  test: {
    environment: "node",
    include: [
      "tests/unit/**/*.test.{ts,tsx}",
      "supabase/tests/**/*.test.ts",
      "src/**/*.test.{ts,tsx}",
    ],
    // Each DB test file boots its own in-process PostgreSQL (PGlite).
    testTimeout: 30_000,
    hookTimeout: 60_000,
    exclude: ["tests/e2e/**", "node_modules/**"],
    restoreMocks: true,
    unstubEnvs: true,
  },
});
