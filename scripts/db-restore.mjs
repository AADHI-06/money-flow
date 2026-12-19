#!/usr/bin/env node
/**
 * Restores a backup made by `npm run db:backup` into the database in
 * .env.local. The database must have the same migrations applied
 * (`npm run db:push -- --yes`) and must not have any users or workspaces yet.
 * Everything happens in one transaction: if any check fails, nothing changes.
 *
 *   npm run db:restore -- backups/money-flow-<date>.backup --yes
 */
import { readFileSync } from "node:fs";

import pg from "pg";

import { parseBackup, restoreBackup } from "./db-backup-core.mjs";
import { normalizeDbUrl, selectProject } from "./db-project.mjs";

const { rest } = selectProject(process.argv.slice(2));
const file = rest.find((a) => !a.startsWith("-"));
if (!file) {
  console.error("Name the backup file: npm run db:restore -- <file> --yes");
  process.exit(1);
}
const text = readFileSync(file, "utf8");
const { header } = parseBackup(text);
const total = Object.values(header.counts).reduce((a, b) => a + b, 0);
console.error(
  `Backup from ${header.createdAt}: ${total} rows in ${Object.keys(header.counts).length} tables.`,
);
if (!rest.includes("--yes")) {
  console.error("Add --yes to restore it into this database.");
  process.exit(1);
}

const client = new pg.Client({
  connectionString: normalizeDbUrl(process.env.SUPABASE_DB_URL),
  ssl: { rejectUnauthorized: false },
});
const query = async (sql, params) => (await client.query(sql, params)).rows;

await client.connect();
try {
  await client.query("begin");
  const result = await restoreBackup(query, text);
  await client.query("commit");
  console.log(
    `Restored ${result.rows} rows in ${result.tables} tables. Counts match and every journal balances.`,
  );
} catch (error) {
  await client.query("rollback").catch(() => {});
  console.error(
    `Restore failed, nothing was changed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
} finally {
  await client.end();
}
