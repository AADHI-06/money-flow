import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { expectDbError, type Role, TestDb } from "./harness";

/** Phase 7 (ADR 0008): CSV import batches. */
let db: TestDb;
let A: string, B: string, C: string, D: string;
let wsA: string;
let groceries: string, salary: string;

const key = () => randomUUID();
const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = iso(new Date());
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86_400_000));
const FP = "a".repeat(64);

async function call<T = string>(role: Role, fn: string, args: Record<string, unknown>) {
  const names = Object.keys(args);
  const [row] = await db.rows<{ result: T }>(
    role,
    `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as result`,
    names.map((n) => args[n]),
  );
  return row!.result;
}

async function account(user: string, ws: string, type: string, opening = 0) {
  return call({ user }, "create_account", {
    p_workspace_id: ws,
    p_name: `${type} ${randomUUID().slice(0, 6)}`,
    p_type: type,
    p_opening_balance_paise: opening,
    p_opening_date: today,
    p_idempotency_key: key(),
  });
}

async function balance(id: string) {
  const [row] = await db.rows<{ balance_paise: string }>(
    "postgres",
    "select balance_paise from public.account_balances where account_id = $1",
    [id],
  );
  return BigInt(row!.balance_paise);
}

interface InRow {
  row_no: number;
  date?: string | null;
  amount_paise?: string | null;
  description?: string | null;
  category?: string | null;
  errors?: string[];
}

const r = (row_no: number, amount: number, extra: Partial<InRow> = {}): InRow => ({
  row_no,
  date: daysAgo(1),
  amount_paise: String(amount),
  description: `Row ${row_no}`,
  ...extra,
});

const createImport = (
  user: string,
  ws: string,
  acct: string,
  rows: InRow[],
  opts: { idem?: string; fingerprint?: string } = {},
) =>
  call({ user }, "create_import", {
    p_workspace_id: ws,
    p_account_id: acct,
    p_file_name: "statement.csv",
    p_fingerprint: opts.fingerprint ?? FP,
    p_mapping: JSON.stringify({
      date: "Date",
      amount: "Amount",
      date_format: "DD/MM/YYYY",
    }),
    p_rows: JSON.stringify(rows),
    p_idempotency_key: opts.idem ?? key(),
  });

interface OutRow {
  row_no: number;
  status: string;
  kind: string;
  include: boolean;
  errors: string[];
  category_id: string | null;
  category_note: string | null;
  duplicate_of: string | null;
  duplicate_of_row: number | null;
  journal_id: string | null;
  amount_paise: string | null;
}

const rowsOf = async (batch: string) =>
  db.rows<OutRow>(
    "postgres",
    "select * from public.import_rows where batch_id = $1 order by row_no",
    [batch],
  );

interface Change {
  row_no: number;
  kind: string;
  include: boolean;
  category_id?: string | null;
  counter_account_id?: string | null;
}

const update = (user: string, ws: string, batch: string, changes: Change[]) =>
  call({ user }, "update_import_rows", {
    p_workspace_id: ws,
    p_batch_id: batch,
    p_changes: JSON.stringify(
      changes.map((c) => ({
        category_id: null,
        counter_account_id: null,
        ...c,
      })),
    ),
  });

const commit = (user: string, ws: string, batch: string, idem = key()) =>
  call({ user }, "commit_import", {
    p_workspace_id: ws,
    p_batch_id: batch,
    p_idempotency_key: idem,
  });

const batchOf = async (batch: string) =>
  (
    await db.rows<{
      status: string;
      imported_count: number;
      skipped_count: number;
      rejected_count: number;
    }>("postgres", "select * from public.import_batches where id = $1", [batch])
  )[0]!;

const journal = async (id: string) =>
  (
    await db.rows<{ event_type: string; status: string; description: string | null }>(
      "postgres",
      "select event_type, status, description from public.journal_entries where id = $1",
      [id],
    )
  )[0]!;

async function category(slug: string) {
  const [row] = await db.rows<{ id: string }>(
    "postgres",
    "select id from public.categories where slug = $1",
    [slug],
  );
  return row!.id;
}

beforeAll(async () => {
  db = await TestDb.create();
  A = await db.createUser("im-a@example.test");
  B = await db.createUser("im-b@example.test");
  C = await db.createUser("im-c@example.test");
  D = await db.createUser("im-d@example.test");
  wsA = await db.personalWorkspaceId(A);
  groceries = await category("groceries");
  salary = await category("salary");
});

afterAll(async () => {
  await db.close();
});

// ---------------------------------------------------------------------------
describe("create_import: checks and classification", () => {
  it("re-checks every value, defaults kinds and matches categories", async () => {
    const bank = await account(A, wsA, "bank", 100_000_00);
    const batch = await createImport(A, wsA, bank, [
      r(1, -250_00, { category: "  GROCERIES " }),
      r(2, 5_000_00, { category: "Salary" }),
      r(3, -10_00, { category: "Not a category" }),
      r(4, 0),
      r(5, -1, { date: "2026-02-30" }),
      r(6, -1, { date: iso(new Date(Date.now() + 400 * 86_400_000)) }),
      r(7, -1, { amount_paise: "12.5" }),
      {
        row_no: 8,
        date: null,
        amount_paise: null,
        errors: ["the date could not be read"],
      },
      r(9, -1, { date: null }),
      r(10, -1, { description: `a\u0007b${"x".repeat(300)}` }),
    ]);
    const rows = await rowsOf(batch);
    const by = (n: number) => rows.find((x) => x.row_no === n)!;

    expect(by(1)).toMatchObject({ status: "ready", kind: "expense", include: true });
    expect(by(1).category_id).toBe(groceries);
    expect(by(2)).toMatchObject({ status: "ready", kind: "income", include: true });
    expect(by(2).category_id).toBe(salary);
    expect(by(3)).toMatchObject({ category_id: null, category_note: "Not a category" });
    expect(by(4).errors).toEqual(["the amount is zero"]);
    expect(by(5).errors).toEqual(["the date is not valid"]);
    expect(by(6).errors).toEqual(["the date is more than a year ahead"]);
    expect(by(7).errors).toEqual(["the amount is not valid"]);
    expect(by(8).errors).toEqual(["the date could not be read"]);
    expect(by(9).errors).toEqual(["the date is missing"]);
    for (const n of [4, 5, 6, 7, 8, 9]) {
      expect(by(n)).toMatchObject({ status: "invalid", kind: "skip", include: false });
    }
    const [desc] = await db.rows<{ description: string }>(
      "postgres",
      "select description from public.import_rows where batch_id = $1 and row_no = 10",
      [batch],
    );
    expect(desc!.description).toHaveLength(200);
    expect(desc!.description).not.toContain("\u0007");
  });

  it("flags duplicates of posted journals and of earlier rows", async () => {
    const bank = await account(A, wsA, "bank", 100_000_00);
    const posted = await call({ user: A }, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: bank,
      p_amount_paise: 300_00,
      p_effective_date: daysAgo(1),
      p_description: "Shop",
      p_idempotency_key: key(),
    });
    const batch = await createImport(A, wsA, bank, [
      r(1, -300_00),
      r(2, 300_00), // other direction: not a duplicate
      r(3, -75_00),
      r(4, -75_00), // same as row 3
      r(5, -300_00, { date: daysAgo(2) }), // other date
    ]);
    const rows = await rowsOf(batch);
    expect(rows[0]).toMatchObject({
      status: "duplicate",
      include: false,
      duplicate_of: posted,
    });
    expect(rows[1]).toMatchObject({ status: "ready" });
    expect(rows[2]).toMatchObject({ status: "ready", include: true });
    expect(rows[3]).toMatchObject({
      status: "duplicate",
      include: false,
      duplicate_of_row: 3,
    });
    expect(rows[4]).toMatchObject({ status: "ready" });

    // A reversed journal is no longer a duplicate.
    await call({ user: A }, "reverse_journal", {
      p_workspace_id: wsA,
      p_journal_id: posted,
      p_reason: "Wrong",
      p_idempotency_key: key(),
    });
    const again = await createImport(A, wsA, bank, [r(1, -300_00)]);
    expect((await rowsOf(again))[0]!.status).toBe("ready");
  });

  it("card statements: money in starts skipped", async () => {
    const card = await account(A, wsA, "credit_card", 0);
    const batch = await createImport(A, wsA, card, [r(1, -500_00), r(2, 500_00)]);
    const rows = await rowsOf(batch);
    expect(rows[0]).toMatchObject({ kind: "expense", include: true });
    expect(rows[1]).toMatchObject({ kind: "skip", include: false, status: "ready" });
  });

  it("refuses bad batches, is idempotent and audited", async () => {
    const bank = await account(A, wsA, "bank", 0);
    const loan = await account(A, wsA, "loan", 10_000_00);
    await expectDbError(
      createImport(A, wsA, loan, [r(1, -1)]),
      /statement account must be/,
    );
    await expectDbError(createImport(A, wsA, bank, []), /1 to 2000 rows/);
    await expectDbError(
      createImport(A, wsA, bank, [r(1, -1)], { fingerprint: "nope" }),
      /fingerprint/,
    );
    await expectDbError(createImport(A, wsA, bank, [r(1, -1), r(1, -2)]), /unique/);
    const many = Array.from({ length: 2001 }, (_, i) => r(i + 1, -1));
    await expectDbError(createImport(A, wsA, bank, many), /1 to 2000 rows/);

    const idem = key();
    const first = await createImport(A, wsA, bank, [r(1, -1)], { idem });
    expect(await createImport(A, wsA, bank, [r(1, -1)], { idem })).toBe(first);
    const audit = await db.rows(
      "postgres",
      "select 1 from public.audit_logs where entity_id = $1 and action = 'import.created'",
      [first],
    );
    expect(audit).toHaveLength(1);
  });

  it("owners and admins import; members and outsiders cannot; nobody writes directly", async () => {
    const ws = await db.createSharedWorkspace("group", A, [
      { userId: B, role: "admin" },
      { userId: C, role: "member" },
    ]);
    const pool = await account(A, ws, "bank", 0);
    const batch = await createImport(B, ws, pool, [r(1, -1)]);
    await expectDbError(createImport(C, ws, pool, [r(1, -1)]), /not authorized/);
    await expectDbError(commit(C, ws, batch), /not authorized/);
    await expectDbError(createImport(D, ws, pool, [r(1, -1)]), /not authorized/);

    // Members read; outsiders see nothing.
    expect(
      await db.rows({ user: C }, "select 1 from public.import_rows where batch_id = $1", [
        batch,
      ]),
    ).toHaveLength(1);
    expect(
      await db.rows({ user: D }, "select 1 from public.import_batches where id = $1", [
        batch,
      ]),
    ).toHaveLength(0);
    await expectDbError(
      db.rows(
        { user: A },
        "update public.import_rows set include = true where batch_id = $1",
        [batch],
      ),
      /permission denied/,
    );
    await expectDbError(
      db.rows({ user: A }, "delete from public.import_batches where id = $1", [batch]),
      /permission denied/,
    );
  });
});

// ---------------------------------------------------------------------------
describe("update_import_rows: review choices", () => {
  it("refuses choices that do not fit the row", async () => {
    const bank = await account(A, wsA, "bank", 0);
    const other = await account(A, wsA, "bank", 0);
    const batch = await createImport(A, wsA, bank, [
      r(1, -100_00),
      r(2, 100_00),
      r(3, 0),
    ]);
    await expectDbError(
      update(A, wsA, batch, [{ row_no: 3, kind: "expense", include: true }]),
      /row 3 is invalid/,
    );
    await expectDbError(
      update(A, wsA, batch, [{ row_no: 2, kind: "expense", include: true }]),
      /cannot be an expense/,
    );
    await expectDbError(
      update(A, wsA, batch, [{ row_no: 1, kind: "income", include: true }]),
      /cannot be income/,
    );
    await expectDbError(
      update(A, wsA, batch, [{ row_no: 1, kind: "transfer", include: true }]),
      /choose the other account/,
    );
    await expectDbError(
      update(A, wsA, batch, [
        { row_no: 1, kind: "transfer", include: true, counter_account_id: bank },
      ]),
      /different account/,
    );
    await expectDbError(
      update(A, wsA, batch, [
        { row_no: 1, kind: "expense", include: true, category_id: salary },
      ]),
      /active expense category/,
    );
    await expectDbError(
      update(A, wsA, batch, [{ row_no: 99, kind: "skip", include: false }]),
      /not in this import/,
    );

    expect(
      await update(A, wsA, batch, [
        { row_no: 1, kind: "transfer", include: true, counter_account_id: other },
        { row_no: 2, kind: "skip", include: true },
      ]),
    ).toBe(2);
    const rows = await rowsOf(batch);
    expect(rows[0]).toMatchObject({ kind: "transfer", include: true });
    expect(rows[1]).toMatchObject({ kind: "skip", include: false });
  });
});

// ---------------------------------------------------------------------------
describe("commit_import", () => {
  it("posts every included row through the posting functions", async () => {
    const bank = await account(A, wsA, "bank", 50_000_00);
    const savings = await account(A, wsA, "bank", 0);
    const card = await account(A, wsA, "credit_card", 2_000_00);
    const batch = await createImport(A, wsA, bank, [
      r(1, -250_00, { category: "Groceries" }),
      r(2, 10_000_00, { category: "Salary" }),
      r(3, -5_000_00),
      r(4, -2_000_00),
      r(5, -99_00),
      r(6, 0),
    ]);
    await update(A, wsA, batch, [
      { row_no: 3, kind: "transfer", include: true, counter_account_id: savings },
      { row_no: 4, kind: "transfer", include: true, counter_account_id: card },
      { row_no: 5, kind: "skip", include: false },
    ]);
    const idem = key();
    expect(await commit(A, wsA, batch, idem)).toBe(batch);

    const rows = await rowsOf(batch);
    // One at a time: remote tests share a single connection.
    const types: string[] = [];
    for (const x of rows.slice(0, 4))
      types.push((await journal(x.journal_id!)).event_type);
    expect(types).toEqual(["expense", "income", "transfer", "credit_card_payment"]);
    expect(rows[4]!.journal_id).toBeNull();
    expect(rows[5]!.journal_id).toBeNull();

    expect(await balance(bank)).toBe(
      50_000_00n - 250_00n + 10_000_00n - 5_000_00n - 2_000_00n,
    );
    expect(await balance(savings)).toBe(5_000_00n);
    expect(await balance(card)).toBe(0n);
    expect(await batchOf(batch)).toMatchObject({
      status: "committed",
      imported_count: 4,
      skipped_count: 1,
      rejected_count: 1,
    });

    // Category on the expense line, mapping remembered, audit written.
    const [line] = await db.rows<{ category_id: string }>(
      "postgres",
      "select category_id from public.ledger_entries where journal_id = $1 and nominal = 'expense'",
      [rows[0]!.journal_id],
    );
    expect(line!.category_id).toBe(groceries);
    const mapping = await db.rows(
      "postgres",
      "select 1 from public.account_import_mappings where account_id = $1",
      [bank],
    );
    expect(mapping).toHaveLength(1);
    const audit = await db.rows<{ metadata: { imported: number } }>(
      "postgres",
      "select metadata from public.audit_logs where entity_id = $1 and action = 'import.committed'",
      [batch],
    );
    expect(audit[0]!.metadata.imported).toBe(4);

    // Retrying is safe; a second, different commit is refused; review is closed.
    expect(await commit(A, wsA, batch, idem)).toBe(batch);
    expect(await balance(savings)).toBe(5_000_00n);
    await expectDbError(commit(A, wsA, batch), /already been imported/);
    await expectDbError(
      update(A, wsA, batch, [{ row_no: 5, kind: "expense", include: true }]),
      /can no longer be changed/,
    );
  });

  it("is all or nothing: one failing row posts nothing", async () => {
    const bank = await account(A, wsA, "bank", 10_000_00);
    const other = await account(A, wsA, "bank", 0);
    const batch = await createImport(A, wsA, bank, [r(1, -100_00), r(2, -200_00)]);
    await update(A, wsA, batch, [
      { row_no: 2, kind: "transfer", include: true, counter_account_id: other },
    ]);
    await call({ user: A }, "archive_account", {
      p_workspace_id: wsA,
      p_account_id: other,
    });

    await expectDbError(commit(A, wsA, batch), /^.*row 2: .*archived/);
    expect(await balance(bank)).toBe(10_000_00n);
    expect((await batchOf(batch)).status).toBe("draft");
    expect((await rowsOf(batch)).every((x) => x.journal_id === null)).toBe(true);
  });

  it("needs at least one included row", async () => {
    const bank = await account(A, wsA, "bank", 0);
    const batch = await createImport(A, wsA, bank, [r(1, 0)]);
    await expectDbError(commit(A, wsA, batch), /at least one row/);
  });

  it("card statements post purchases and bill payments", async () => {
    const bank = await account(A, wsA, "bank", 10_000_00);
    const card = await account(A, wsA, "credit_card", 0);
    const batch = await createImport(A, wsA, card, [r(1, -800_00), r(2, 800_00)]);
    await expectDbError(
      update(A, wsA, batch, [{ row_no: 2, kind: "income", include: true }]),
      /cannot be income/,
    );
    await update(A, wsA, batch, [
      { row_no: 2, kind: "transfer", include: true, counter_account_id: bank },
    ]);
    await commit(A, wsA, batch);
    const rows = await rowsOf(batch);
    expect((await journal(rows[0]!.journal_id!)).event_type).toBe("credit_card_purchase");
    expect((await journal(rows[1]!.journal_id!)).event_type).toBe("credit_card_payment");
    expect(await balance(card)).toBe(0n);
    expect(await balance(bank)).toBe(9_200_00n);
  });
});

// ---------------------------------------------------------------------------
describe("cancel, purge and reverse", () => {
  it("cancels a draft and deletes its rows", async () => {
    const bank = await account(A, wsA, "bank", 0);
    const batch = await createImport(A, wsA, bank, [r(1, -1)]);
    await call({ user: A }, "cancel_import", { p_workspace_id: wsA, p_batch_id: batch });
    expect(await rowsOf(batch)).toHaveLength(0);
    expect((await batchOf(batch)).status).toBe("cancelled");
    await expectDbError(commit(A, wsA, batch), /already been imported or cancelled/);
  });

  it("purges drafts older than 7 days only", async () => {
    const bank = await account(A, wsA, "bank", 0);
    const old = await createImport(A, wsA, bank, [r(1, -1)]);
    const fresh = await createImport(A, wsA, bank, [r(1, -1)]);
    await db.rows(
      "postgres",
      "update public.import_batches set created_at = now() - interval '8 days' where id = $1",
      [old],
    );
    await call({ user: A }, "purge_stale_imports", { p_workspace_id: wsA });
    expect(
      await db.rows("postgres", "select 1 from public.import_batches where id = $1", [
        old,
      ]),
    ).toHaveLength(0);
    expect(await rowsOf(fresh)).toHaveLength(1);
  });

  it("reverses a whole import in one step", async () => {
    const bank = await account(A, wsA, "bank", 10_000_00);
    const batch = await createImport(A, wsA, bank, [
      r(1, -100_00),
      r(2, -200_00),
      r(3, 300_00),
    ]);
    await commit(A, wsA, batch);
    const rows = await rowsOf(batch);
    // One row was already reversed on its own.
    await call({ user: A }, "reverse_journal", {
      p_workspace_id: wsA,
      p_journal_id: rows[2]!.journal_id,
      p_reason: "Wrong",
      p_idempotency_key: key(),
    });
    // A refund blocks the reversal until it is reversed.
    const refund = await call({ user: A }, "record_refund", {
      p_workspace_id: wsA,
      p_original_journal_id: rows[0]!.journal_id,
      p_amount_paise: 50_00,
      p_effective_date: today,
      p_description: null,
      p_idempotency_key: key(),
    });
    const reverseImport = (user = A) =>
      call({ user }, "reverse_import", {
        p_workspace_id: wsA,
        p_batch_id: batch,
        p_reason: "Wrong file",
      });
    await expectDbError(reverseImport(), /row 1: reverse the refunds/);
    expect((await journal(rows[1]!.journal_id!)).status).toBe("posted");

    await call({ user: A }, "reverse_journal", {
      p_workspace_id: wsA,
      p_journal_id: refund,
      p_reason: "Undo",
      p_idempotency_key: key(),
    });
    expect(await reverseImport()).toBe(2);
    expect(await balance(bank)).toBe(10_000_00n);
    expect((await batchOf(batch)).status).toBe("reversed");
    expect(await reverseImport()).toBe(0);
    await expectDbError(reverseImport(B), /not authorized/);
  });
});
