#!/usr/bin/env node
/**
 * Runs a Supabase CLI database command against the project's
 * SUPABASE_DB_URL (.env.local), without passing the connection string through
 * a shell and with it redacted from all output (ADR 0011).
 *
 *   node scripts/supabase-db.mjs push --dry-run
 *   node scripts/supabase-db.mjs push --yes
 *   node scripts/supabase-db.mjs types   # writes src/types/database.ts
 *
 * Only push, lint, diff, dump and types are allowed: nothing that resets or
 * seeds a database.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { normalizeDbUrl, selectProject } from "./db-project.mjs";

const [subcommand, ...argv] = process.argv.slice(2);
const { rest } = selectProject(argv);

const rawDbUrl = process.env.SUPABASE_DB_URL;
if (!rawDbUrl) {
  console.error("SUPABASE_DB_URL is not set (expected in .env.local).");
  process.exit(1);
}

const dbUrl = normalizeDbUrl(rawDbUrl);
const typesFile = fileURLToPath(new URL("../src/types/database.ts", import.meta.url));

const allowed = new Set(["push", "lint", "diff", "dump", "types"]);
if (!allowed.has(subcommand)) {
  console.error(`Unsupported subcommand. Use one of: ${[...allowed].join(", ")}`);
  process.exit(1);
}

const cli = fileURLToPath(
  new URL("../node_modules/supabase/dist/supabase.js", import.meta.url),
);
const result = spawnSync(
  process.execPath,
  subcommand === "types"
    ? [
        cli,
        "gen",
        "types",
        "--lang",
        "typescript",
        "--schema",
        "public",
        `--remote=${dbUrl}`,
        ...rest,
      ]
    : [cli, "db", subcommand, `--remote=${dbUrl}`, ...rest],
  {
    encoding: "utf8",
    input: "y\n",
  },
);

const redact = (text) =>
  (text ?? "")
    .split(dbUrl)
    .join("<db-url>")
    .split(rawDbUrl)
    .join("<db-url>")
    .replace(/postgres(?:ql)?:\/\/\S+/g, "<db-url>");

process.stderr.write(redact(result.stderr));

if (subcommand === "types") {
  // Write only on success so a failed run never truncates the existing file.
  if (result.status === 0 && result.stdout.includes("export type Database")) {
    const header = [
      "/**",
      " * Supabase database types — GENERATED. Do not edit by hand.",
      " * Regenerate after applying migrations: `npm run db:types`.",
      " * Types describe table shapes only; grants and RLS (supabase/migrations)",
      " * still decide what each role may actually read or write.",
      " */",
      "",
    ].join("\n");
    writeFileSync(typesFile, header + result.stdout);
    console.error(`Wrote ${typesFile}`);
  } else {
    console.error("Type generation failed; src/types/database.ts left unchanged.");
    process.exit(result.status || 1);
  }
  process.exit(0);
}

process.stdout.write(redact(result.stdout));
process.exit(result.status ?? 1);
