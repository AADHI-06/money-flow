/**
 * Backup and restore of the app's data, without Docker or pg_dump (ADR 0011).
 *
 * The schema is not backed up: it is rebuilt from supabase/migrations. A
 * backup holds the rows of every app table plus the auth users they belong
 * to, as one line per table:
 *
 *   line 1      {"format":"money-flow-backup","version":1,...,"counts":{...}}
 *   line 2..n   <schema.table>\t<the table's rows as jsonb text>
 *
 * Rows are produced and consumed by Postgres as jsonb text and never parsed
 * in JavaScript, so BIGINT paise amounts keep every digit.
 *
 * `query(sql, params)` must return the result rows and run every call in the
 * same transaction. Callers own the transaction.
 */

export const FORMAT = "money-flow-backup";
export const VERSION = 1;

/** Auth tables needed to sign in again after a restore. */
const AUTH_TABLES = ["auth.users", "auth.identities"];
/** Transient or always-empty tables that a restore does not need. */
const SKIPPED = new Set(["private.rate_limit_buckets", "private.workspace_purges"]);

const quoteIdent = (name) => `"${name.replaceAll('"', '""')}"`;
const quoteTable = (table) => table.split(".").map(quoteIdent).join(".");

/** Base tables to back up, in a stable order. */
export async function backupTables(query) {
  const rows = await query(
    `select table_schema || '.' || table_name as name
       from information_schema.tables
      where table_type = 'BASE TABLE'
        and (table_schema in ('public', 'private')
             or table_schema || '.' || table_name = any($1))
      order by table_schema = 'auth' desc, table_schema, table_name`,
    [AUTH_TABLES],
  );
  return rows.map((r) => r.name).filter((name) => !SKIPPED.has(name));
}

async function appliedMigrations(query) {
  const [exists] = await query(
    `select to_regclass('supabase_migrations.schema_migrations') is not null as ok`,
  );
  if (!exists?.ok) return null;
  const rows = await query(
    "select version from supabase_migrations.schema_migrations order by version",
  );
  return rows.map((r) => String(r.version));
}

/** Builds the backup text. Run inside a read-only, repeatable-read transaction. */
export async function createBackup(query, { fingerprint = null, now = new Date() } = {}) {
  const tables = await backupTables(query);
  const counts = {};
  const lines = [];
  for (const table of tables) {
    const [row] = await query(
      `select count(*)::int as n,
              coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)), '[]'::jsonb)::text as rows
         from ${quoteTable(table)} t`,
    );
    counts[table] = row.n;
    lines.push(`${table}\t${row.rows}`);
  }
  const header = {
    format: FORMAT,
    version: VERSION,
    createdAt: now.toISOString(),
    fingerprint,
    migrations: await appliedMigrations(query),
    counts,
  };
  return `${JSON.stringify(header)}\n${lines.join("\n")}\n`;
}

/** Splits a backup into its header and per-table jsonb text, without parsing rows. */
export function parseBackup(text) {
  const lines = text.split("\n").filter((l) => l.length > 0);
  let header;
  try {
    header = JSON.parse(lines[0] ?? "");
  } catch {
    throw new Error("This is not a Money Flow backup file.");
  }
  if (header?.format !== FORMAT) throw new Error("This is not a Money Flow backup file.");
  if (header.version !== VERSION)
    throw new Error(`Unsupported backup version ${header.version}.`);
  const tables = lines.slice(1).map((line) => {
    const tab = line.indexOf("\t");
    if (tab < 1) throw new Error("The backup file is damaged.");
    return { table: line.slice(0, tab), rows: line.slice(tab + 1) };
  });
  for (const { table } of tables)
    if (!Object.hasOwn(header.counts, table))
      throw new Error(`The backup file is damaged (${table} has no row count).`);
  return { header, tables };
}

/**
 * Loads a backup into an empty database whose migrations are already
 * applied. Triggers and foreign-key checks are paused while loading (the data
 * was consistent when it was backed up), then the result is verified: row
 * counts match and every journal balances. Run inside a read-write
 * transaction and roll it back if this throws.
 */
export async function restoreBackup(query, text) {
  const { header, tables } = parseBackup(text);

  const migrations = await appliedMigrations(query);
  if (header.migrations && migrations) {
    const want = header.migrations.join(",");
    if (migrations.join(",") !== want)
      throw new Error(
        "The database's applied migrations differ from the backup's. Apply the same migrations (npm run db:push) before restoring.",
      );
  }

  const [busy] = await query(
    `select (select count(*) from auth.users)::int as users,
            (select count(*) from public.workspaces)::int as workspaces`,
  );
  if (busy.users > 0 || busy.workspaces > 0)
    throw new Error(
      "The database already has users or workspaces. Restore only into an empty database.",
    );

  const present = new Set(await backupTables(query));
  for (const { table } of tables)
    if (!present.has(table)) throw new Error(`The database has no table ${table}.`);

  await query("set local session_replication_role = replica");
  for (const { table, rows } of tables) {
    // With no users or workspaces, the only rows here are reference data the
    // migrations seeded (such as system categories) under new random IDs.
    // The backup's copies, with the IDs its other rows refer to, replace them.
    await query(`delete from ${quoteTable(table)}`);
    if (header.counts[table] === 0) continue;
    // Only columns present in both the table and the backup rows, so a
    // missing column falls back to its default; generated columns are
    // computed again.
    const columns = await query(
      `select a.attname as name
         from pg_attribute a
        where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped
          and a.attgenerated = ''
          and exists (select 1 from jsonb_array_elements($2::jsonb) e where e ? a.attname)
        order by a.attnum`,
      [table, rows],
    );
    const list = columns.map((c) => quoteIdent(c.name)).join(", ");
    await query(
      `insert into ${quoteTable(table)} (${list}) overriding system value
       select ${list} from jsonb_populate_recordset(null::${quoteTable(table)}, $1::jsonb)`,
      [rows],
    );
    // Identity columns continue after the restored values.
    const identities = await query(
      `select a.attname as name from pg_attribute a
        where a.attrelid = $1::regclass and a.attidentity <> '' and not a.attisdropped`,
      [table],
    );
    for (const { name } of identities)
      await query(
        `select setval(pg_get_serial_sequence($1, $2),
                       (select max(${quoteIdent(name)}) from ${quoteTable(table)}))`,
        [table, name],
      );
  }
  await query("set local session_replication_role = origin");

  for (const { table } of tables) {
    const [row] = await query(`select count(*)::int as n from ${quoteTable(table)}`);
    if (row.n !== header.counts[table])
      throw new Error(
        `${table} has ${row.n} rows after the restore; the backup had ${header.counts[table]}.`,
      );
  }
  const [unbalanced] = await query(
    `select count(*)::int as n from (
       select journal_id from public.ledger_entries
        group by journal_id
       having sum(case side when 'debit' then amount_paise else -amount_paise end) <> 0
     ) j`,
  );
  if (unbalanced.n > 0)
    throw new Error(`${unbalanced.n} journals do not balance after the restore.`);

  return {
    tables: tables.length,
    rows: Object.values(header.counts).reduce((a, b) => a + b, 0),
  };
}
