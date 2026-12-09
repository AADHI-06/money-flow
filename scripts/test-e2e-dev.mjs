#!/usr/bin/env node
/**
 * Runs the full E2E suite (including signed-in tests) against a NON-PRODUCTION
 * Supabase project: dev (.env.local, the default) or `--target staging`
 * (.env.staging.local). Refuses production (ADR 0010 §2).
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { parseTargetArgs, TARGETS } from "./db-target.mjs";

const { target = "dev", rest } = parseTargetArgs(process.argv.slice(2));
if (target !== "dev" && target !== "staging") {
  console.error("E2E runs only against --target dev or --target staging.");
  process.exit(1);
}
const envFile = TARGETS[target];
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
