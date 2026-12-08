#!/usr/bin/env node
/**
 * Runs the database security tests against the real development Supabase
 * database in SUPABASE_DB_URL (from .env.local), plus the API-level checks.
 * DB tests roll back everything; API checks reuse fixed synthetic
 * `@example.test` users. Never point this at production.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
if (!process.env.SUPABASE_DB_URL) {
  console.error("SUPABASE_DB_URL is not set (expected in .env.local).");
  process.exit(1);
}

const vitest = fileURLToPath(
  new URL("../node_modules/vitest/vitest.mjs", import.meta.url),
);
const result = spawnSync(
  process.execPath,
  [vitest, "run", "supabase/tests", "--no-file-parallelism", ...process.argv.slice(2)],
  { stdio: "inherit", env: { ...process.env, DB_TEST_TARGET: "remote" } },
);
process.exit(result.status ?? 1);
