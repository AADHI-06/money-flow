import { mkdirSync, writeFileSync, existsSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";

import { SIGNED_IN_STATE } from "./tests/e2e/env";

// Signed-in projects need the state file to exist even when setup is skipped.
if (!existsSync(SIGNED_IN_STATE)) {
  mkdirSync("playwright/.auth", { recursive: true });
  writeFileSync(SIGNED_IN_STATE, JSON.stringify({ cookies: [], origins: [] }));
}

/**
 * E2E configuration.
 *
 * The suite builds and serves its own production bundle in `.next-e2e/` on a
 * dedicated port, so it never reuses or overwrites your normal `.next/` build
 * or a dev server on :3000.
 *
 * Supabase:
 * - By default the build uses placeholder Supabase settings pointing at an
 *   unreachable address. Signed-out flows (redirects, auth pages, validation)
 *   are fully testable this way; nothing leaves the machine.
 * - To also run signed-in tests, provide a NON-PRODUCTION project and a
 *   confirmed test user via environment variables:
 *     E2E_SUPABASE_URL, E2E_SUPABASE_ANON_KEY, E2E_SUPABASE_SERVICE_ROLE_KEY,
 *     E2E_USER_EMAIL, E2E_USER_PASSWORD
 *
 * Set PLAYWRIGHT_DEV_SERVER=1 to test against `next dev` instead of a build.
 */
const PORT = Number(process.env.E2E_PORT ?? 3210);
const baseURL = `http://localhost:${PORT}`;
const isCI = Boolean(process.env.CI);
const useDevServer = process.env.PLAYWRIGHT_DEV_SERVER === "1";
const hasRealSupabase = Boolean(process.env.E2E_SUPABASE_URL);

const appEnv: Record<string, string> = {
  NEXT_DIST_DIR: ".next-e2e",
  NEXT_PUBLIC_APP_URL: baseURL,
  NEXT_PUBLIC_SUPABASE_URL: process.env.E2E_SUPABASE_URL ?? "http://127.0.0.1:54399",
  NEXT_PUBLIC_SUPABASE_ANON_KEY:
    process.env.E2E_SUPABASE_ANON_KEY ?? "e2e-placeholder-anon-key",
  SUPABASE_SERVICE_ROLE_KEY:
    process.env.E2E_SUPABASE_SERVICE_ROLE_KEY ?? "e2e-placeholder-service-role-key",
  NEXT_TELEMETRY_DISABLED: "1",
};

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  // A remote dev project is shared and far away: keep concurrency modest.
  workers: isCI ? 1 : hasRealSupabase ? 2 : undefined,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  metadata: { hasRealSupabase },
  // Server actions against a remote dev project make several round trips
  // (RPC + revalidation); allow more time than local runs.
  expect: { timeout: hasRealSupabase ? 15_000 : 5_000 },
  projects: [
    // Signs the test user in once and saves the session (signed-in runs only).
    { name: "setup", testMatch: /auth\.setup\.ts/ },

    // Signed-out flows: no stored session.
    {
      name: "desktop-chromium",
      testMatch: /(auth-guest|a11y-guest)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mobile-chromium",
      testMatch: /(auth-guest|a11y-guest)\.spec\.ts/,
      use: { ...devices["Pixel 7"] },
    },

    // Signed-in flows reuse the saved session.
    {
      name: "desktop-signed-in",
      testMatch:
        /(app-shell|accounts|transactions|shared-spaces|splits|budgets-savings|imports|investments-analytics|account|a11y)\.spec\.ts/,
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"], storageState: SIGNED_IN_STATE },
    },
    {
      name: "mobile-signed-in",
      testMatch:
        /(app-shell|accounts|transactions|shared-spaces|splits|budgets-savings|imports|investments-analytics|account|a11y)\.spec\.ts/,
      dependencies: ["setup"],
      use: { ...devices["Pixel 7"], storageState: SIGNED_IN_STATE },
    },

    // Sign-out revokes the user's sessions, so it runs after everything else.
    {
      name: "sign-out",
      testMatch: /sign-out\.spec\.ts/,
      dependencies: ["desktop-signed-in", "mobile-signed-in"],
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: useDevServer
      ? `npx next dev --port ${PORT}`
      : `npx next build && npx next start --port ${PORT}`,
    url: `${baseURL}/login`,
    env: appEnv,
    reuseExistingServer: false,
    timeout: 300_000,
  },
});
