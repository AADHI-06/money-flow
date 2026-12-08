import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { expectDbError, type Role, TestDb } from "./harness";

/** Phase 3: categories, refunds, transaction listing, ledger-based reports. */
let db: TestDb;
let A: string, B: string;
let wsA: string, wsB: string;
let bank: string, cash: string, card: string, loan: string, invest: string;
let groceries: string, salary: string;

const key = () => randomUUID();
const today = new Date().toISOString().slice(0, 10);

async function rpc<T = string>(role: Role, fn: string, args: Record<string, unknown>) {
  const names = Object.keys(args);
  const [row] = await db.rows<{ result: T }>(
    role,
    `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as result`,
    names.map((n) => args[n]),
  );
  return row!.result;
}

const post = (user: string, fn: string, args: Record<string, unknown>) =>
  rpc({ user }, fn, {
    p_effective_date: today,
    p_description: null,
    p_idempotency_key: key(),
    ...args,
  });

async function account(user: string, ws: string, type: string, opening = 0) {
  return rpc({ user }, "create_account", {
    p_workspace_id: ws,
    p_name: `${type} ${randomUUID().slice(0, 6)}`,
    p_type: type,
    p_opening_balance_paise: opening,
    p_opening_date: today,
    p_idempotency_key: key(),
  });
}

async function balance(user: string, id: string) {
  const [row] = await db.rows<{ balance_paise: string }>(
    { user },
    "select balance_paise from public.account_balances where account_id = $1",
    [id],
  );
  return BigInt(row!.balance_paise);
}

async function systemCategory(slug: string) {
  const [row] = await db.rows<{ id: string }>(
    "postgres",
    "select id from public.categories where slug = $1",
    [slug],
  );
  return row!.id;
}

async function monthFlow(user: string, ws: string) {
  const rows = await db.rows<{ income_paise: string; expense_paise: string }>(
    { user },
    "select * from public.cash_flow_by_month($1, $2, $3)",
    [ws, today, today],
  );
  return {
    income: BigInt(rows[0]?.income_paise ?? "0"),
    expense: BigInt(rows[0]?.expense_paise ?? "0"),
  };
}

beforeAll(async () => {
  db = await TestDb.create();
  A = await db.createUser("tx-a@example.test");
  B = await db.createUser("tx-b@example.test");
  wsA = await db.personalWorkspaceId(A);
  wsB = await db.personalWorkspaceId(B);
  bank = await account(A, wsA, "bank", 100_000_00);
  cash = await account(A, wsA, "cash", 5_000_00);
  card = await account(A, wsA, "credit_card", 0);
  loan = await account(A, wsA, "loan", 50_000_00);
  invest = await account(A, wsA, "investment", 0);
  groceries = await systemCategory("groceries");
  salary = await systemCategory("salary");
});

afterAll(async () => {
  await db.close();
});

describe("categories", () => {
  it("system categories are readable by every signed-in user", async () => {
    const rows = await db.rows<{ slug: string }>(
      { user: B },
      "select slug from public.categories where workspace_id is null",
    );
    expect(rows.map((r) => r.slug)).toEqual(
      expect.arrayContaining(["groceries", "salary"]),
    );
  });

  it("custom categories are private to their workspace", async () => {
    const id = await rpc({ user: A }, "create_category", {
      p_workspace_id: wsA,
      p_name: "Pet care",
      p_kind: "expense",
    });
    const asB = await db.rows(
      { user: B },
      "select * from public.categories where id = $1",
      [id],
    );
    expect(asB).toEqual([]);
    await expectDbError(
      post(B, "record_expense", {
        p_workspace_id: wsB,
        p_funding_account_id: await account(B, wsB, "cash", 100_00),
        p_amount_paise: 1_00,
        p_category_id: id,
      }),
      /not available in this workspace/,
    );
  });

  it("supports one level of subcategories with matching kind", async () => {
    const parent = await rpc({ user: A }, "create_category", {
      p_workspace_id: wsA,
      p_name: "Kids",
      p_kind: "expense",
    });
    const child = await rpc({ user: A }, "create_category", {
      p_workspace_id: wsA,
      p_name: "School fees",
      p_kind: "expense",
      p_parent_id: parent,
    });
    await expectDbError(
      rpc({ user: A }, "create_category", {
        p_workspace_id: wsA,
        p_name: "Too deep",
        p_kind: "expense",
        p_parent_id: child,
      }),
      /cannot have subcategories/,
    );
    await expectDbError(
      rpc({ user: A }, "create_category", {
        p_workspace_id: wsA,
        p_name: "Wrong kind",
        p_kind: "income",
        p_parent_id: parent,
      }),
      /kind must match/,
    );
  });

  it("category kind must match the ledger line", async () => {
    await expectDbError(
      post(A, "record_expense", {
        p_workspace_id: wsA,
        p_funding_account_id: cash,
        p_amount_paise: 1_00,
        p_category_id: salary,
      }),
      /must match the line/,
    );
  });

  it("archived categories cannot be used for new entries", async () => {
    const id = await rpc({ user: A }, "create_category", {
      p_workspace_id: wsA,
      p_name: "Temporary",
      p_kind: "expense",
    });
    await rpc({ user: A }, "archive_category", {
      p_workspace_id: wsA,
      p_category_id: id,
    });
    await expectDbError(
      post(A, "record_expense", {
        p_workspace_id: wsA,
        p_funding_account_id: cash,
        p_amount_paise: 1_00,
        p_category_id: id,
      }),
      /archived/,
    );
  });

  it("system categories cannot be archived or edited by users", async () => {
    await expectDbError(
      rpc({ user: A }, "archive_category", {
        p_workspace_id: wsA,
        p_category_id: groceries,
      }),
      /not found in this workspace/,
    );
    await expectDbError(
      db.rows({ user: A }, "update public.categories set name = 'x' where id = $1", [
        groceries,
      ]),
      /permission denied/,
    );
  });

  it("members cannot create categories in another user's workspace", async () => {
    await expectDbError(
      rpc({ user: B }, "create_category", {
        p_workspace_id: wsA,
        p_name: "X",
        p_kind: "expense",
      }),
      /not authorized/,
    );
  });
});

describe("refunds", () => {
  it("a partial refund restores the bank account and reduces the same category", async () => {
    const before = await balance(A, bank);
    const expense = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: bank,
      p_amount_paise: 2_000_00,
      p_category_id: groceries,
      p_description: "Weekly shop",
    });
    const refund = await post(A, "record_refund", {
      p_workspace_id: wsA,
      p_original_journal_id: expense,
      p_amount_paise: 500_00,
    });
    expect(await balance(A, bank)).toBe(before - 1_500_00n);

    const lines = await db.rows<{
      nominal: string | null;
      side: string;
      category_id: string | null;
    }>(
      "postgres",
      "select nominal, side, category_id from public.ledger_entries where journal_id = $1 order by line_no",
      [refund],
    );
    expect(lines).toEqual([
      { nominal: null, side: "debit", category_id: null },
      { nominal: "expense", side: "credit", category_id: groceries },
    ]);
    const [tx] = await db.rows<{ refund_of: string; description: string }>(
      { user: A },
      "select refund_of, description from public.transactions where id = $1",
      [refund],
    );
    expect(tx).toEqual({ refund_of: expense, description: "Refund: Weekly shop" });
  });

  it("refunds cannot exceed the amount still refundable", async () => {
    const expense = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: cash,
      p_amount_paise: 1_000_00,
    });
    await post(A, "record_refund", {
      p_workspace_id: wsA,
      p_original_journal_id: expense,
      p_amount_paise: 600_00,
    });
    await expectDbError(
      post(A, "record_refund", {
        p_workspace_id: wsA,
        p_original_journal_id: expense,
        p_amount_paise: 400_01,
      }),
      /exceeds the amount still refundable/,
    );
    await post(A, "record_refund", {
      p_workspace_id: wsA,
      p_original_journal_id: expense,
      p_amount_paise: 400_00,
    });
  });

  it("refunding a card purchase reduces the card liability", async () => {
    const purchase = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: card,
      p_amount_paise: 3_000_00,
    });
    await post(A, "record_refund", {
      p_workspace_id: wsA,
      p_original_journal_id: purchase,
      p_amount_paise: 3_000_00,
    });
    expect(await balance(A, card)).toBe(0n);
  });

  it("only expenses can be refunded, and not after reversal", async () => {
    const income = await post(A, "record_income", {
      p_workspace_id: wsA,
      p_account_id: bank,
      p_amount_paise: 1_00,
    });
    await expectDbError(
      post(A, "record_refund", {
        p_workspace_id: wsA,
        p_original_journal_id: income,
        p_amount_paise: 1,
      }),
      /only expenses/,
    );
    const expense = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: bank,
      p_amount_paise: 1_00,
    });
    await rpc({ user: A }, "reverse_journal", {
      p_workspace_id: wsA,
      p_journal_id: expense,
      p_reason: "mistake",
      p_idempotency_key: key(),
    });
    await expectDbError(
      post(A, "record_refund", {
        p_workspace_id: wsA,
        p_original_journal_id: expense,
        p_amount_paise: 1,
      }),
      /reversed transaction cannot be refunded/,
    );
  });

  it("an expense with active refunds cannot be reversed until the refunds are", async () => {
    const expense = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: bank,
      p_amount_paise: 800_00,
    });
    const refund = await post(A, "record_refund", {
      p_workspace_id: wsA,
      p_original_journal_id: expense,
      p_amount_paise: 300_00,
    });
    const reverse = (id: string) =>
      rpc({ user: A }, "reverse_journal", {
        p_workspace_id: wsA,
        p_journal_id: id,
        p_reason: "undo",
        p_idempotency_key: key(),
      });
    await expectDbError(reverse(expense), /reverse the refunds/);
    await reverse(refund);
    await reverse(expense);
  });

  it("refund retries with the same key post once", async () => {
    const expense = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: cash,
      p_amount_paise: 100_00,
    });
    const args = {
      p_workspace_id: wsA,
      p_original_journal_id: expense,
      p_amount_paise: 50_00,
      p_effective_date: today,
      p_description: null,
      p_idempotency_key: key(),
    };
    const first = await rpc({ user: A }, "record_refund", args);
    const second = await rpc({ user: A }, "record_refund", args);
    expect(second).toBe(first);
  });

  it("other users cannot refund someone else's expense", async () => {
    const expense = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: bank,
      p_amount_paise: 1_00,
    });
    await expectDbError(
      post(B, "record_refund", {
        p_workspace_id: wsA,
        p_original_journal_id: expense,
        p_amount_paise: 1,
      }),
      /not authorized/,
    );
    await expectDbError(
      post(B, "record_refund", {
        p_workspace_id: wsB,
        p_original_journal_id: expense,
        p_amount_paise: 1,
      }),
      /not found in this workspace/,
    );
  });
});

describe("transactions view", () => {
  it("lists journals with total, accounts and category, as text amounts", async () => {
    const id = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: bank,
      p_amount_paise: 123_45,
      p_category_id: groceries,
      p_description: "Vegetables",
    });
    const [row] = await db.rows<{
      amount_paise: string;
      account_ids: string[];
      category_id: string;
      event_type: string;
    }>(
      { user: A },
      "select amount_paise, account_ids, category_id, event_type from public.transactions where id = $1",
      [id],
    );
    expect(row).toEqual({
      amount_paise: "12345",
      account_ids: [bank],
      category_id: groceries,
      event_type: "expense",
    });
  });

  it("supports filtering by account and searching descriptions", async () => {
    await post(A, "record_income", {
      p_workspace_id: wsA,
      p_account_id: cash,
      p_amount_paise: 1_00,
      p_description: "Unique-needle-123",
    });
    const rows = await db.rows<{ description: string }>(
      { user: A },
      `select description from public.transactions
       where workspace_id = $1 and account_ids @> array[$2]::uuid[] and description ilike '%needle%'`,
      [wsA, cash],
    );
    expect(rows).toEqual([{ description: "Unique-needle-123" }]);
  });

  it("is invisible to other users", async () => {
    expect(
      await db.rows(
        { user: B },
        "select * from public.transactions where workspace_id = $1",
        [wsA],
      ),
    ).toEqual([]);
  });
});

describe("reports", () => {
  it("count income and expense, and exclude transfers, card payments and principal", async () => {
    const user = await db.createUser("report@example.test");
    const ws = await db.personalWorkspaceId(user);
    const b = await account(user, ws, "bank", 100_000_00);
    const c = await account(user, ws, "cash", 0);
    const cc = await account(user, ws, "credit_card", 0);
    const ln = await account(user, ws, "loan", 0);
    const inv = await account(user, ws, "investment", 0);

    await post(user, "record_income", {
      p_workspace_id: ws,
      p_account_id: b,
      p_amount_paise: 50_000_00,
      p_category_id: salary,
    });
    await post(user, "record_expense", {
      p_workspace_id: ws,
      p_funding_account_id: b,
      p_amount_paise: 1_000_00,
      p_category_id: groceries,
    });
    const cardBuy = await post(user, "record_expense", {
      p_workspace_id: ws,
      p_funding_account_id: cc,
      p_amount_paise: 2_000_00,
    });
    // None of these are income or expense:
    await post(user, "record_transfer", {
      p_workspace_id: ws,
      p_from_account_id: b,
      p_to_account_id: c,
      p_amount_paise: 5_000_00,
    });
    await post(user, "pay_credit_card", {
      p_workspace_id: ws,
      p_from_account_id: b,
      p_card_account_id: cc,
      p_amount_paise: 2_000_00,
    });
    await post(user, "record_loan_disbursement", {
      p_workspace_id: ws,
      p_loan_account_id: ln,
      p_to_account_id: b,
      p_amount_paise: 10_000_00,
    });
    await post(user, "record_investment_purchase", {
      p_workspace_id: ws,
      p_from_account_id: b,
      p_investment_account_id: inv,
      p_amount_paise: 3_000_00,
      p_fees_paise: 0,
    });
    // Interest is an expense; principal is not:
    await post(user, "record_loan_repayment", {
      p_workspace_id: ws,
      p_from_account_id: b,
      p_loan_account_id: ln,
      p_principal_paise: 4_000_00,
      p_interest_paise: 300_00,
      p_fees_paise: 0,
    });
    // Refund nets against expense:
    await post(user, "record_refund", {
      p_workspace_id: ws,
      p_original_journal_id: cardBuy,
      p_amount_paise: 500_00,
    });

    expect(await monthFlow(user, ws)).toEqual({
      income: 50_000_00n,
      expense: 1_000_00n + 2_000_00n + 300_00n - 500_00n,
    });
  });

  it("reversals net to zero", async () => {
    const user = await db.createUser("report2@example.test");
    const ws = await db.personalWorkspaceId(user);
    const b = await account(user, ws, "bank", 1_000_00);
    const e = await post(user, "record_expense", {
      p_workspace_id: ws,
      p_funding_account_id: b,
      p_amount_paise: 400_00,
    });
    await rpc({ user }, "reverse_journal", {
      p_workspace_id: ws,
      p_journal_id: e,
      p_reason: "dup",
      p_idempotency_key: key(),
    });
    expect((await monthFlow(user, ws)).expense).toBe(0n);
  });

  it("groups spending by category, with uncategorized separately", async () => {
    const user = await db.createUser("report3@example.test");
    const ws = await db.personalWorkspaceId(user);
    const b = await account(user, ws, "bank", 10_000_00);
    await post(user, "record_expense", {
      p_workspace_id: ws,
      p_funding_account_id: b,
      p_amount_paise: 700_00,
      p_category_id: groceries,
    });
    await post(user, "record_expense", {
      p_workspace_id: ws,
      p_funding_account_id: b,
      p_amount_paise: 200_00,
    });
    const rows = await db.rows<{
      category_id: string | null;
      category_name: string | null;
      amount_paise: string;
    }>(
      { user },
      "select category_id, category_name, amount_paise from public.totals_by_category($1, $2, $3)",
      [ws, today, today],
    );
    expect(rows).toEqual([
      { category_id: groceries, category_name: "Groceries", amount_paise: "70000" },
      { category_id: null, category_name: null, amount_paise: "20000" },
    ]);
  });

  it("return nothing for workspaces the caller cannot access", async () => {
    const flow = await db.rows(
      { user: B },
      "select * from public.cash_flow_by_month($1, $2, $3)",
      [wsA, "2000-01-01", "2999-12-31"],
    );
    expect(flow).toEqual([]);
    const cats = await db.rows(
      { user: B },
      "select * from public.totals_by_category($1, $2, $3)",
      [wsA, "2000-01-01", "2999-12-31"],
    );
    expect(cats).toEqual([]);
  });

  it("existing accounts still balance after Phase 3 changes", async () => {
    expect(await balance(A, loan)).toBe(50_000_00n);
    expect(await balance(A, invest)).toBe(0n);
  });
});

describe("idempotency key reuse across different targets", () => {
  it("a reversal key reused for another journal does not mark it reversed", async () => {
    const first = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: cash,
      p_amount_paise: 10_00,
    });
    const second = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: cash,
      p_amount_paise: 20_00,
    });
    const reused = key();
    await rpc({ user: A }, "reverse_journal", {
      p_workspace_id: wsA,
      p_journal_id: first,
      p_reason: "first",
      p_idempotency_key: reused,
    });
    const before = await balance(A, cash);

    await expectDbError(
      rpc({ user: A }, "reverse_journal", {
        p_workspace_id: wsA,
        p_journal_id: second,
        p_reason: "second",
        p_idempotency_key: reused,
      }),
      /idempotency key was already used/,
    );

    const [row] = await db.rows<{ status: string; reversed_by: string | null }>(
      "postgres",
      "select status, reversed_by from public.journal_entries where id = $1",
      [second],
    );
    expect(row).toMatchObject({ status: "posted", reversed_by: null });
    expect(await balance(A, cash)).toBe(before);
  });

  it("a refund key reused for another expense is rejected", async () => {
    const first = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: cash,
      p_amount_paise: 30_00,
    });
    const second = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: cash,
      p_amount_paise: 40_00,
    });
    const reused = key();
    await post(A, "record_refund", {
      p_workspace_id: wsA,
      p_original_journal_id: first,
      p_amount_paise: 5_00,
      p_idempotency_key: reused,
    });
    await expectDbError(
      post(A, "record_refund", {
        p_workspace_id: wsA,
        p_original_journal_id: second,
        p_amount_paise: 5_00,
        p_idempotency_key: reused,
      }),
      /idempotency key was already used/,
    );
  });
});
