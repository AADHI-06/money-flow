#!/usr/bin/env node
/**
 * Runs the database security tests against a hosted Supabase database
 * (--target dev or --target staging), plus the API-level checks. DB tests
 * roll back everything; API checks reuse fixed synthetic `@example.test`
 * users. Refuses production.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { selectTarget } from "./db-target.mjs";

const { rest } = selectTarget(process.argv.slice(2), { allowProd: false });

const vitest = fileURLToPath(
  new URL("../node_modules/vitest/vitest.mjs", import.meta.url),
);
const result = spawnSync(
  process.execPath,
  [vitest, "run", "supabase/tests", "--no-file-parallelism", ...rest],
  { stdio: "inherit", env: { ...process.env, DB_TEST_TARGET: "remote" } },
);
process.exit(result.status ?? 1);
