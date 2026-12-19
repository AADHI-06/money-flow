import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createBackup,
  parseBackup,
  restoreBackup,
} from "../../scripts/db-backup-core.mjs";
import { isRemote, type Role, TestDb, type Tx } from "./harness";

/**
 * ADR 0011: the Docker-free backup restores every row exactly. A backup of
 * the restored database is identical to the original backup.
 */
let source: TestDb;
let A: string, B: string, C: string;
const today = "2026-12-01";
const key = () => randomUUID();
const NOW = new Date("2026-12-19T00:00:00Z");

async function call<T = string>(role: Role, fn: string, args: Record<string, unknown>) {
  const names = Object.keys(args);
  const [row] = await source.rows<{ result: T }>(
    role,
    `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as result`,
    names.map((n) => args[n]),
  );
  return row!.result;
}

const account = (user: string, ws: string, type: string, opening = 0) =>
  call({ user }, "create_account", {
    p_workspace_id: ws,
    p_name: `${type} ${randomUUID().slice(0, 6)}`,
    p_type: type,
    p_opening_balance_paise: opening,
    p_opening_date: "2026-11-01",
    p_idempotency_key: key(),
  });

const queryOf = (tx: Tx) => async (sql: string, params?: unknown[]) =>
  (await tx.query<Record<string, unknown>>(sql, params ?? [])).rows;

const backupOf = (db: TestDb) =>
  db.as("postgres", (tx) => createBackup(queryOf(tx), { now: NOW }));

beforeAll(async () => {
  if (isRemote) return;
  source = await TestDb.create();
  A = await source.createUser("backup-a@example.test", { display_name: "A" });
  B = await source.createUser("backup-b@example.test");
  C = await source.createUser("backup-c@example.test");
  const wsA = await source.personalWorkspaceId(A);
  const bank = await account(A, wsA, "bank", 50_000_00);
  const card = await account(A, wsA, "credit_card");
  await call({ user: A }, "record_expense", {
    p_workspace_id: wsA,
    p_funding_account_id: card,
    p_amount_paise: 1_234_56,
    p_effective_date: today,
    p_description: "Groceries",
    p_idempotency_key: key(),
    p_payment_instrument_id: null,
    p_category_id: null,
  });
  const group = await source.createSharedWorkspace("group", B, [
    { userId: A, role: "member" },
    { userId: C, role: "member" },
  ]);
  const pool = await account(B, group, "bank");
  await call({ user: A }, "record_contribution", {
    p_workspace_id: group,
    p_pooled_account_id: pool,
    p_amount_paise: 1_500_00,
    p_effective_date: today,
    p_description: null,
    p_idempotency_key: key(),
    p_source_account_id: bank,
    p_contributor_id: null,
  });
  await call({ user: A }, "record_split_expense", {
    p_workspace_id: group,
    p_payer_id: A,
    p_amount_paise: 1_000_00,
    p_effective_date: today,
    p_description: "Dinner",
    p_category_id: null,
    p_method: "equal",
    p_participants: JSON.stringify([
      { member_id: A },
      { member_id: B },
      { member_id: C },
    ]),
    p_idempotency_key: key(),
    p_source_account_id: bank,
  });
  await call({ user: A }, "record_settlement", {
    p_workspace_id: group,
    p_from_id: B,
    p_to_id: A,
    p_amount_paise: 333_33,
    p_effective_date: today,
    p_note: null,
    p_idempotency_key: key(),
    p_personal_account_id: bank,
  });
});

afterAll(async () => {
  await source?.close();
});

describe.skipIf(isRemote)("backup and restore", () => {
  it("restores every row exactly into an empty database", async () => {
    const original = await backupOf(source);
    const { header } = parseBackup(original);
    expect(header.counts["public.ledger_entries"]).toBeGreaterThan(8);
    expect(header.counts["public.split_participants"]).toBe(3);
    expect(header.counts["auth.users"]).toBe(3);

    const target = await TestDb.create();
    try {
      const result = await target.as("postgres", (tx) =>
        restoreBackup(queryOf(tx), original),
      );
      expect(result.rows).toBe(Object.values(header.counts).reduce((a, b) => a + b, 0));
      expect(await backupOf(target)).toBe(original);

      // Identity columns continue after the restored rows.
      const [ids] = await target.rows<{ ok: boolean }>(
        "postgres",
        `select (select last_value from pg_sequences
                  where schemaname = 'public' and sequencename like 'ledger_entries_id%')
                = (select max(id) from public.ledger_entries) as ok`,
      );
      expect(ids!.ok).toBe(true);
    } finally {
      await target.close();
    }
  });

  it("refuses a database that already has data, and changes nothing", async () => {
    const original = await backupOf(source);
    await expect(
      source.as("postgres", (tx) => restoreBackup(queryOf(tx), original)),
    ).rejects.toThrow(/only into an empty database/);
    expect(await backupOf(source)).toBe(original);
  });

  it("rejects files that are not intact backups", () => {
    expect(() => parseBackup("hello\n")).toThrow(/not a Money Flow backup/);
    expect(() =>
      parseBackup(
        '{"format":"money-flow-backup","version":1,"counts":{}}\nno tab here\n',
      ),
    ).toThrow(/damaged/);
    expect(() =>
      parseBackup(
        '{"format":"money-flow-backup","version":1,"counts":{}}\npublic.accounts\t[]\n',
      ),
    ).toThrow(/no row count/);
  });
});
