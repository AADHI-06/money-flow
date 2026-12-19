#!/usr/bin/env node
/**
 * Runs the full E2E suite (including signed-in tests) against the Supabase
 * project in .env.local. That is the live database (ADR 0011): the signed-in
 * tests sign in as E2E_USER_EMAIL and create records in that test account's
 * own workspaces, which RLS keeps invisible to everyone else. Run it when
 * checking a release, not routinely.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { ENV_FILE as envFile } from "./db-project.mjs";

const rest = process.argv.slice(2);
if (!existsSync(envFile)) {
  console.error(`${envFile} not found.`);
  process.exit(1);
}
process.loadEnvFile(envFile);

const required = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "E2E_USER_EMAIL",
  "E2E_USER_PASSWORD",
];
const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing in ${envFile}: ${missing.join(", ")}`);
  process.exit(1);
}

const env = {
  ...process.env,
  E2E_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  E2E_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  E2E_SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
};
// The E2E server sets its own app URL and dist dir.
delete env.NEXT_PUBLIC_APP_URL;

const cli = fileURLToPath(
  new URL("../node_modules/@playwright/test/cli.js", import.meta.url),
);
const result = spawnSync(process.execPath, [cli, "test", ...rest], {
  stdio: "inherit",
  env,
});
process.exit(result.status ?? 1);
