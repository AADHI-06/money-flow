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
  [
    vitest,
    "run",
    // Run the given test files, or the whole folder when none are named.
    ...(rest.some((arg) => !arg.startsWith("-")) ? [] : ["supabase/tests"]),
    "--no-file-parallelism",
    // Every query is a network round trip to the hosted database, so the
    // longer scenarios take far more than the 30 s that suits PGlite. A
    // test that times out keeps querying on the shared connection and breaks
    // the tests after it, so give remote runs plenty of room.
    "--testTimeout=300000",
    ...rest,
  ],
  { stdio: "inherit", env: { ...process.env, DB_TEST_TARGET: "remote" } },
);
process.exit(result.status ?? 1);
