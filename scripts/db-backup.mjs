#!/usr/bin/env node
/**
 * Saves a backup of all app data from the database in .env.local to
 * backups/money-flow-<date>.backup (git-ignored). No Docker or pg_dump needed;
 * see scripts/db-backup-core.mjs for the format and docs/OPERATIONS.md for
 * how to restore.
 *
 *   npm run db:backup
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import pg from "pg";

import { createBackup, parseBackup } from "./db-backup-core.mjs";
import { normalizeDbUrl, selectProject } from "./db-project.mjs";

const { fingerprint } = selectProject(process.argv.slice(2));
const client = new pg.Client({
  connectionString: normalizeDbUrl(process.env.SUPABASE_DB_URL),
  ssl: { rejectUnauthorized: false },
});
const query = async (sql, params) => (await client.query(sql, params)).rows;

await client.connect();
let text;
try {
  // One consistent snapshot of every table.
  await client.query("begin transaction isolation level repeatable read read only");
  text = await createBackup(query, { fingerprint });
  await client.query("rollback");
} finally {
  await client.end();
}

const { header } = parseBackup(text);
const dir = "backups";
mkdirSync(dir, { recursive: true });
const stamp = header.createdAt.replace(/[:]/g, "-").replace(/\..*$/, "");
const file = join(dir, `money-flow-${stamp}.backup`);
writeFileSync(file, text, { mode: 0o600 });

const total = Object.values(header.counts).reduce((a, b) => a + b, 0);
console.log(
  `Saved ${file}: ${Object.keys(header.counts).length} tables, ${total} rows, ${(text.length / 1024).toFixed(0)} KB.`,
);
console.log(
  "It contains your financial data and account emails. Keep a copy somewhere private, off this PC.",
);
