import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { expectDbError, type Role, TestDb } from "./harness";

/**
 * Accounting invariants (docs/FINANCIAL_RULES.md, docs/TESTING.md §1–2).
 * Every write goes through the public RPCs, as the signed-in user.
 */
let db: TestDb;
let A: string, B: string, M: string, N: string;
let wsA: string, wsB: string, group: string;

const key = () => randomUUID();
const today = new Date().toISOString().slice(0, 10);

async function rpc<T = string>(
  role: Role,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const names = Object.keys(args);
  const params = names.map((n, i) => `${n} => $${i + 1}`).join(", ");
  const [row] = await db.rows<{ result: T }>(
    role,
    `select public.${fn}(${params}) as result`,
    names.map((n) => args[n]),
  );
  return row!.result;
}

async function createAccount(
  user: string,
  ws: string,
  type: string,
  opening = 0,
  name = `${type} ${randomUUID().slice(0, 6)}`,
  extra: Record<string, unknown> = {},
) {
  return rpc({ user }, "create_account", {
    p_workspace_id: ws,
    p_name: name,
    p_type: type,
    p_opening_balance_paise: opening,
    p_opening_date: today,
    p_idempotency_key: key(),
    ...extra,
  });
}

async function balance(user: string, accountId: string): Promise<bigint> {
  const [row] = await db.rows<{ balance_paise: string }>(
    { user },
    "select balance_paise from public.account_balances where account_id = $1",
    [accountId],
  );
  if (!row) throw new Error("balance not visible");
  return BigInt(row.balance_paise);
}

async function journalLines(journalId: string) {
  return db.rows<{
    account_id: string | null;
    nominal: string | null;
    side: string;
    amount: string;
  }>(
    "postgres",
    `select account_id, nominal, side, amount_paise::text as amount
     from public.ledger_entries where journal_id = $1 order by line_no`,
    [journalId],
  );
}

const post = (user: string, fn: string, args: Record<string, unknown>) =>
  rpc({ user }, fn, {
    p_effective_date: today,
    p_description: null,
    p_idempotency_key: key(),
    ...args,
  });

beforeAll(async () => {
  db = await TestDb.create();
  A = await db.createUser("ledger-a@example.test");
  B = await db.createUser("ledger-b@example.test");
  M = await db.createUser("ledger-member@example.test");
  N = await db.createUser("ledger-member2@example.test");
  wsA = await db.personalWorkspaceId(A);
  wsB = await db.personalWorkspaceId(B);
  group = await db.createSharedWorkspace("group", A, [
    { userId: B, role: "admin" },
    { userId: M, role: "member" },
    { userId: N, role: "member" },
  ]);
});

afterAll(async () => {
  await db.close();
});

describe("accounts and opening balances", () => {
  it("posts an explicit, balanced opening journal for an asset", async () => {
    const bank = await createAccount(A, wsA, "bank", 50_000_00);
    expect(await balance(A, bank)).toBe(50_000_00n);

    const [j] = await db.rows<{ id: string; event_type: string }>(
      "postgres",
      "select j.id, j.event_type from public.journal_entries j join public.ledger_entries l on l.journal_id = j.id where l.account_id = $1",
      [bank],
    );
    expect(j?.event_type).toBe("opening_balance");
    expect(await journalLines(j!.id)).toEqual([
      { account_id: bank, nominal: null, side: "debit", amount: "5000000" },
      {
        account_id: null,
        nominal: "opening_balance_equity",
        side: "credit",
        amount: "5000000",
      },
    ]);
  });

  it("shows a liability opening balance as the amount owed (positive)", async () => {
    const card = await createAccount(A, wsA, "credit_card", 12_000_00, undefined, {
      p_credit_limit_paise: 100_000_00,
    });
    expect(await balance(A, card)).toBe(12_000_00n);
  });

  it("creates no journal for a zero opening balance", async () => {
    const cash = await createAccount(A, wsA, "cash", 0);
    expect(await balance(A, cash)).toBe(0n);
    const lines = await db.rows(
      "postgres",
      "select 1 from public.ledger_entries where account_id = $1",
      [cash],
    );
    expect(lines).toEqual([]);
  });

  it("is idempotent per key", async () => {
    const k = key();
    const args = {
      p_workspace_id: wsA,
      p_name: "Idempotent bank",
      p_type: "bank",
      p_opening_balance_paise: 100,
      p_opening_date: today,
      p_idempotency_key: k,
    };
    const first = await rpc({ user: A }, "create_account", args);
    const second = await rpc({ user: A }, "create_account", args);
    expect(second).toBe(first);
    expect(await balance(A, first)).toBe(100n);
  });

  it("rejects negative openings, credit limits on non-cards, and duplicate active names", async () => {
    await expectDbError(createAccount(A, wsA, "bank", -1), /cannot be negative/);
    await expectDbError(
      createAccount(A, wsA, "bank", 0, undefined, { p_credit_limit_paise: 5 }),
      /accounts_credit_limit_cards_only/,
    );
    await createAccount(A, wsA, "bank", 0, "Salary account");
    await expectDbError(
      createAccount(A, wsA, "cash", 0, "salary account"),
      /accounts_active_name_unique/,
    );
  });
});

describe("core accounting events", () => {
  let bank: string, cash: string, card: string, loan: string, invest: string;

  beforeAll(async () => {
    bank = await createAccount(A, wsA, "bank", 100_000_00);
    cash = await createAccount(A, wsA, "cash", 2_000_00);
    card = await createAccount(A, wsA, "credit_card", 0);
    loan = await createAccount(A, wsA, "loan", 0);
    invest = await createAccount(A, wsA, "investment", 0);
  });

  it("income increases the money account and recognizes income", async () => {
    const j = await post(A, "record_income", {
      p_workspace_id: wsA,
      p_account_id: bank,
      p_amount_paise: 75_000_00,
    });
    expect(await balance(A, bank)).toBe(175_000_00n);
    expect((await journalLines(j)).map((l) => l.nominal ?? l.side)).toEqual([
      "debit",
      "income",
    ]);
  });

  it("expense reduces the money account and recognizes expense", async () => {
    await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: cash,
      p_amount_paise: 500_00,
    });
    expect(await balance(A, cash)).toBe(1_500_00n);
  });

  it("bank-to-cash transfer moves money without income or expense", async () => {
    const before = (await balance(A, bank)) + (await balance(A, cash));
    const j = await post(A, "record_transfer", {
      p_workspace_id: wsA,
      p_from_account_id: bank,
      p_to_account_id: cash,
      p_amount_paise: 3_000_00,
    });
    expect((await balance(A, bank)) + (await balance(A, cash))).toBe(before);
    expect((await journalLines(j)).every((l) => l.nominal === null)).toBe(true);
  });

  it("credit-card purchase raises the liability and records the expense", async () => {
    const j = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: card,
      p_amount_paise: 4_500_00,
    });
    expect(await balance(A, card)).toBe(4_500_00n);
    const [row] = await db.rows<{ event_type: string }>(
      "postgres",
      "select event_type from public.journal_entries where id = $1",
      [j],
    );
    expect(row?.event_type).toBe("credit_card_purchase");
    expect((await journalLines(j)).map((l) => l.nominal)).toContain("expense");
  });

  it("paying the card bill reduces bank and liability, without a second expense", async () => {
    const bankBefore = await balance(A, bank);
    const j = await post(A, "pay_credit_card", {
      p_workspace_id: wsA,
      p_from_account_id: bank,
      p_card_account_id: card,
      p_amount_paise: 4_500_00,
    });
    expect(await balance(A, card)).toBe(0n);
    expect(await balance(A, bank)).toBe(bankBefore - 4_500_00n);
    expect((await journalLines(j)).some((l) => l.nominal === "expense")).toBe(false);
  });

  it("loan proceeds raise cash and the liability; repayment splits principal from interest and fees", async () => {
    await post(A, "record_loan_disbursement", {
      p_workspace_id: wsA,
      p_loan_account_id: loan,
      p_to_account_id: bank,
      p_amount_paise: 50_000_00,
    });
    expect(await balance(A, loan)).toBe(50_000_00n);

    const bankBefore = await balance(A, bank);
    const j = await post(A, "record_loan_repayment", {
      p_workspace_id: wsA,
      p_from_account_id: bank,
      p_loan_account_id: loan,
      p_principal_paise: 10_000_00,
      p_interest_paise: 800_00,
      p_fees_paise: 50_00,
    });
    expect(await balance(A, loan)).toBe(40_000_00n);
    expect(await balance(A, bank)).toBe(bankBefore - 10_850_00n);
    expect(await journalLines(j)).toEqual([
      { account_id: loan, nominal: null, side: "debit", amount: "1000000" },
      { account_id: null, nominal: "expense", side: "debit", amount: "85000" },
      { account_id: bank, nominal: null, side: "credit", amount: "1085000" },
    ]);
  });

  it("rejects repaying more principal than is outstanding", async () => {
    await expectDbError(
      post(A, "record_loan_repayment", {
        p_workspace_id: wsA,
        p_from_account_id: bank,
        p_loan_account_id: loan,
        p_principal_paise: 40_000_01,
        p_interest_paise: 0,
        p_fees_paise: 0,
      }),
      /exceeds the outstanding loan balance/,
    );
  });

  it("investment purchase moves value to the investment asset; only fees are expense", async () => {
    const j = await post(A, "record_investment_purchase", {
      p_workspace_id: wsA,
      p_from_account_id: bank,
      p_investment_account_id: invest,
      p_amount_paise: 20_000_00,
      p_fees_paise: 20_00,
    });
    expect(await balance(A, invest)).toBe(20_000_00n);
    const expense = (await journalLines(j)).filter((l) => l.nominal === "expense");
    expect(expense).toEqual([
      { account_id: null, nominal: "expense", side: "debit", amount: "2000" },
    ]);
  });

  it("investment sale records realized gain or loss against cost basis", async () => {
    const gain = await post(A, "record_investment_sale", {
      p_workspace_id: wsA,
      p_investment_account_id: invest,
      p_to_account_id: bank,
      p_proceeds_paise: 6_000_00,
      p_cost_basis_paise: 5_000_00,
    });
    expect(
      (await journalLines(gain)).find((l) => l.nominal === "investment_gain")?.amount,
    ).toBe("100000");

    const loss = await post(A, "record_investment_sale", {
      p_workspace_id: wsA,
      p_investment_account_id: invest,
      p_to_account_id: bank,
      p_proceeds_paise: 4_000_00,
      p_cost_basis_paise: 5_000_00,
    });
    expect(
      (await journalLines(loss)).find((l) => l.nominal === "investment_loss")?.amount,
    ).toBe("100000");
    expect(await balance(A, invest)).toBe(10_000_00n);
  });

  it("rejects selling more cost basis than the investment holds", async () => {
    await expectDbError(
      post(A, "record_investment_sale", {
        p_workspace_id: wsA,
        p_investment_account_id: invest,
        p_to_account_id: bank,
        p_proceeds_paise: 1,
        p_cost_basis_paise: 10_000_01,
      }),
      /exceeds the investment account balance/,
    );
  });

  it("every journal in the ledger balances", async () => {
    const unbalanced = await db.rows(
      "postgres",
      `select journal_id from public.ledger_entries group by journal_id
       having sum(case side when 'debit' then amount_paise else -amount_paise end) <> 0
          or count(*) < 2`,
    );
    expect(unbalanced).toEqual([]);
  });
});

describe("payment instruments", () => {
  let bank: string, otherBank: string, cash: string, upi: string;

  beforeAll(async () => {
    bank = await createAccount(A, wsA, "bank", 10_000_00);
    otherBank = await createAccount(A, wsA, "bank", 10_000_00);
    cash = await createAccount(A, wsA, "cash", 1_000_00);
    upi = await rpc({ user: A }, "create_payment_instrument", {
      p_workspace_id: wsA,
      p_type: "upi",
      p_label: "Primary UPI",
      p_linked_account_id: bank,
    });
  });

  it("a UPI payment reduces the linked bank account, never a separate balance", async () => {
    const j = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: bank,
      p_amount_paise: 250_00,
      p_payment_instrument_id: upi,
    });
    expect(await balance(A, bank)).toBe(9_750_00n);
    const [row] = await db.rows<{ payment_instrument_id: string }>(
      "postgres",
      "select payment_instrument_id from public.journal_entries where id = $1",
      [j],
    );
    expect(row?.payment_instrument_id).toBe(upi);
    const instrumentHasBalance = await db.rows(
      "postgres",
      "select 1 from public.account_balances where account_id = $1",
      [upi],
    );
    expect(instrumentHasBalance).toEqual([]);
  });

  it("rejects an instrument that is not linked to the funding account", async () => {
    await expectDbError(
      post(A, "record_expense", {
        p_workspace_id: wsA,
        p_funding_account_id: otherBank,
        p_amount_paise: 1_00,
        p_payment_instrument_id: upi,
      }),
      /linked to the funding bank account/,
    );
    await expectDbError(
      post(A, "record_expense", {
        p_workspace_id: wsA,
        p_funding_account_id: cash,
        p_amount_paise: 1_00,
        p_payment_instrument_id: upi,
      }),
      /linked to the funding bank account/,
    );
  });

  it("instruments link only to bank accounts and store at most the last 4 digits", async () => {
    await expectDbError(
      rpc({ user: A }, "create_payment_instrument", {
        p_workspace_id: wsA,
        p_type: "debit_card",
        p_label: "Card",
        p_linked_account_id: cash,
      }),
      /must be one of: bank/,
    );
    await expectDbError(
      rpc({ user: A }, "create_payment_instrument", {
        p_workspace_id: wsA,
        p_type: "debit_card",
        p_label: "Card",
        p_linked_account_id: bank,
        p_last4: "4111111111111111",
      }),
      /payment_instruments_last4_format/,
    );
    await expectDbError(
      rpc({ user: A }, "create_payment_instrument", {
        p_workspace_id: wsA,
        p_type: "upi",
        p_label: "UPI",
        p_linked_account_id: bank,
        p_last4: "1234",
      }),
      /payment_instruments_last4_cards_only/,
    );
  });
});

describe("reversals and immutability", () => {
  let bank: string;
  let journal: string;

  beforeAll(async () => {
    bank = await createAccount(A, wsA, "bank", 10_000_00);
    journal = await post(A, "record_expense", {
      p_workspace_id: wsA,
      p_funding_account_id: bank,
      p_amount_paise: 1_234_00,
    });
  });

  it("reversal restores balances and links both journals", async () => {
    const rev = await rpc({ user: A }, "reverse_journal", {
      p_workspace_id: wsA,
      p_journal_id: journal,
      p_reason: "Entered twice",
      p_idempotency_key: key(),
    });
    expect(await balance(A, bank)).toBe(10_000_00n);
    const rows = await db.rows<{
      id: string;
      status: string;
      reversal_of: string | null;
      reversed_by: string | null;
    }>(
      "postgres",
      "select id, status, reversal_of, reversed_by from public.journal_entries where id in ($1, $2)",
      [journal, rev],
    );
    expect(rows.find((r) => r.id === journal)).toMatchObject({
      status: "reversed",
      reversed_by: rev,
    });
    expect(rows.find((r) => r.id === rev)).toMatchObject({
      status: "posted",
      reversal_of: journal,
    });
  });

  it("cannot reverse twice or reverse a reversal", async () => {
    await expectDbError(
      rpc({ user: A }, "reverse_journal", {
        p_workspace_id: wsA,
        p_journal_id: journal,
        p_reason: "again",
        p_idempotency_key: key(),
      }),
      /already reversed/,
    );
    const [rev] = await db.rows<{ id: string }>(
      "postgres",
      "select id from public.journal_entries where reversal_of = $1",
      [journal],
    );
    await expectDbError(
      rpc({ user: A }, "reverse_journal", {
        p_workspace_id: wsA,
        p_journal_id: rev!.id,
        p_reason: "undo",
        p_idempotency_key: key(),
      }),
      /cannot itself be reversed/,
    );
  });

  it("requires a reason", async () => {
    const j = await post(A, "record_income", {
      p_workspace_id: wsA,
      p_account_id: bank,
      p_amount_paise: 1,
    });
    await expectDbError(
      rpc({ user: A }, "reverse_journal", {
        p_workspace_id: wsA,
        p_journal_id: j,
        p_reason: "  ",
        p_idempotency_key: key(),
      }),
      /reason is required/,
    );
  });

  it("ledger lines cannot be updated or deleted, even by privileged roles", async () => {
    await expectDbError(
      db.rows(
        "postgres",
        "update public.ledger_entries set amount_paise = 1 where journal_id = $1",
        [journal],
      ),
      /immutable/,
    );
    await expectDbError(
      db.rows("service_role", "delete from public.ledger_entries where journal_id = $1", [
        journal,
      ]),
      /immutable/,
    );
    await expectDbError(
      db.rows("postgres", "truncate public.ledger_entries cascade"),
      /immutable/,
    );
  });

  it("journals cannot be edited or deleted", async () => {
    await expectDbError(
      db.rows(
        "postgres",
        "update public.journal_entries set description = 'edited' where id = $1",
        [journal],
      ),
      /immutable/,
    );
    await expectDbError(
      db.rows("postgres", "delete from public.journal_entries where id = $1", [journal]),
      /cannot be deleted/,
    );
  });

  it("an unbalanced or single-line journal cannot be committed, even by a superuser", async () => {
    await expectDbError(
      db.as("postgres", async (tx) => {
        const j = await tx.query<{ id: string }>(
          `insert into public.journal_entries (workspace_id, effective_date, event_type, idempotency_key, created_by)
           values ($1, current_date, 'income', $2, $3) returning id`,
          [wsA, key(), A],
        );
        await tx.query(
          `insert into public.ledger_entries (workspace_id, journal_id, line_no, account_id, side, amount_paise)
           values ($1, $2, 1, $3, 'debit', 100), ($1, $2, 2, $3, 'credit', 99)`,
          [wsA, j.rows[0]!.id, bank],
        );
      }),
      /unbalanced/,
    );
    await expectDbError(
      db.as("postgres", async (tx) => {
        await tx.query(
          `insert into public.journal_entries (workspace_id, effective_date, event_type, idempotency_key, created_by)
           values ($1, current_date, 'income', $2, $3)`,
          [wsA, key(), A],
        );
      }),
      /at least two lines/,
    );
  });

  it("a ledger line cannot reference another workspace's account", async () => {
    const bankB = await createAccount(B, wsB, "bank", 0);
    await expectDbError(
      db.as("postgres", async (tx) => {
        const j = await tx.query<{ id: string }>(
          `insert into public.journal_entries (workspace_id, effective_date, event_type, idempotency_key, created_by)
           values ($1, current_date, 'income', $2, $3) returning id`,
          [wsA, key(), A],
        );
        await tx.query(
          `insert into public.ledger_entries (workspace_id, journal_id, line_no, account_id, side, amount_paise)
           values ($1, $2, 1, $3, 'debit', 100)`,
          [wsA, j.rows[0]!.id, bankB],
        );
      }),
      /ledger_entries_account_fkey/,
    );
  });
});

describe("idempotency", () => {
  it("retrying with the same key posts once", async () => {
    const bank = await createAccount(A, wsA, "bank", 0);
    const k = key();
    const args = {
      p_workspace_id: wsA,
      p_account_id: bank,
      p_amount_paise: 1_000_00,
      p_effective_date: today,
      p_description: "Salary",
      p_idempotency_key: k,
    };
    const first = await rpc({ user: A }, "record_income", args);
    const second = await rpc({ user: A }, "record_income", args);
    expect(second).toBe(first);
    expect(await balance(A, bank)).toBe(1_000_00n);
  });

  it("refuses to reuse a key for a different kind of operation", async () => {
    const bank = await createAccount(A, wsA, "bank", 10_00);
    const k = key();
    await rpc({ user: A }, "record_income", {
      p_workspace_id: wsA,
      p_account_id: bank,
      p_amount_paise: 1,
      p_effective_date: today,
      p_description: null,
      p_idempotency_key: k,
    });
    await expectDbError(
      rpc({ user: A }, "record_expense", {
        p_workspace_id: wsA,
        p_funding_account_id: bank,
        p_amount_paise: 1,
        p_effective_date: today,
        p_description: null,
        p_idempotency_key: k,
      }),
      /different operation/,
    );
  });
});

describe("validation", () => {
  let bank: string, card: string, loan: string;

  beforeAll(async () => {
    bank = await createAccount(A, wsA, "bank", 1_000_00);
    card = await createAccount(A, wsA, "credit_card", 0);
    loan = await createAccount(A, wsA, "loan", 0);
  });

  it.each([0, -100])("rejects non-positive amount %s", async (amount) => {
    await expectDbError(
      post(A, "record_income", {
        p_workspace_id: wsA,
        p_account_id: bank,
        p_amount_paise: amount,
      }),
      /between 1 and/,
    );
  });

  it("rejects fractional paise", async () => {
    await expectDbError(
      post(A, "record_income", {
        p_workspace_id: wsA,
        p_account_id: bank,
        p_amount_paise: "10.5",
      }),
      /invalid input syntax for type bigint/,
    );
  });

  it("enforces account types per event", async () => {
    await expectDbError(
      post(A, "record_income", {
        p_workspace_id: wsA,
        p_account_id: card,
        p_amount_paise: 1,
      }),
      /must be one of/,
    );
    await expectDbError(
      post(A, "record_transfer", {
        p_workspace_id: wsA,
        p_from_account_id: bank,
        p_to_account_id: loan,
        p_amount_paise: 1,
      }),
      /must be one of/,
    );
    await expectDbError(
      post(A, "pay_credit_card", {
        p_workspace_id: wsA,
        p_from_account_id: bank,
        p_card_account_id: loan,
        p_amount_paise: 1,
      }),
      /must be one of: credit_card/,
    );
    await expectDbError(
      post(A, "record_transfer", {
        p_workspace_id: wsA,
        p_from_account_id: bank,
        p_to_account_id: bank,
        p_amount_paise: 1,
      }),
      /must differ/,
    );
  });

  it("rejects dates more than a year ahead", async () => {
    await expectDbError(
      post(A, "record_income", {
        p_workspace_id: wsA,
        p_account_id: bank,
        p_amount_paise: 1,
        p_effective_date: "2999-01-01",
      }),
      /too far in the future/,
    );
  });

  it("rejects postings to archived accounts but keeps their history and balance", async () => {
    const old = await createAccount(A, wsA, "bank", 700_00);
    await rpc({ user: A }, "archive_account", { p_workspace_id: wsA, p_account_id: old });
    await expectDbError(
      post(A, "record_income", {
        p_workspace_id: wsA,
        p_account_id: old,
        p_amount_paise: 1,
      }),
      /archived/,
    );
    expect(await balance(A, old)).toBe(700_00n);
  });
});

describe("reconciliation", () => {
  it("posts a reasoned adjustment to match the actual balance", async () => {
    const bank = await createAccount(A, wsA, "bank", 1_000_00);
    const j = await rpc({ user: A }, "reconcile_account", {
      p_workspace_id: wsA,
      p_account_id: bank,
      p_actual_balance_paise: 950_00,
      p_effective_date: today,
      p_reason: "Bank charges not recorded",
      p_idempotency_key: key(),
    });
    expect(await balance(A, bank)).toBe(950_00n);
    const [row] = await db.rows<{ event_type: string; reason: string }>(
      "postgres",
      "select event_type, reason from public.journal_entries where id = $1",
      [j],
    );
    expect(row).toEqual({
      event_type: "adjustment",
      reason: "Bank charges not recorded",
    });
  });

  it("adjusts liabilities in the right direction", async () => {
    const card = await createAccount(A, wsA, "credit_card", 500_00);
    await rpc({ user: A }, "reconcile_account", {
      p_workspace_id: wsA,
      p_account_id: card,
      p_actual_balance_paise: 650_00,
      p_effective_date: today,
      p_reason: "Statement shows more",
      p_idempotency_key: key(),
    });
    expect(await balance(A, card)).toBe(650_00n);
  });

  it("does nothing when already in balance and requires a reason", async () => {
    const cash = await createAccount(A, wsA, "cash", 100_00);
    expect(
      await rpc({ user: A }, "reconcile_account", {
        p_workspace_id: wsA,
        p_account_id: cash,
        p_actual_balance_paise: 100_00,
        p_effective_date: today,
        p_reason: "Counted",
        p_idempotency_key: key(),
      }),
    ).toBeNull();
    await expectDbError(
      rpc({ user: A }, "reconcile_account", {
        p_workspace_id: wsA,
        p_account_id: cash,
        p_actual_balance_paise: 1,
        p_effective_date: today,
        p_reason: "",
        p_idempotency_key: key(),
      }),
      /reason is required/,
    );
  });
});

describe("authorization and isolation", () => {
  let bankA: string;

  beforeAll(async () => {
    bankA = await createAccount(A, wsA, "bank", 5_000_00);
    await createAccount(A, wsA, "cash", 0);
  });

  it("another user cannot post to, or create accounts in, someone's Personal workspace", async () => {
    await expectDbError(
      post(B, "record_expense", {
        p_workspace_id: wsA,
        p_funding_account_id: bankA,
        p_amount_paise: 1,
      }),
      /not authorized/,
    );
    await expectDbError(createAccount(B, wsA, "bank", 0), /not authorized/);
  });

  it("an account id from another workspace is rejected", async () => {
    await expectDbError(
      post(B, "record_income", {
        p_workspace_id: wsB,
        p_account_id: bankA,
        p_amount_paise: 1,
      }),
      /account not found in this workspace/,
    );
  });

  it("other users cannot read accounts, journals, ledger lines, or balances", async () => {
    for (const sql of [
      "select * from public.accounts where workspace_id = $1",
      "select * from public.journal_entries where workspace_id = $1",
      "select * from public.ledger_entries where workspace_id = $1",
      "select * from public.account_balances where workspace_id = $1",
      "select * from public.payment_instruments where workspace_id = $1",
    ]) {
      expect(await db.rows({ user: B }, sql, [wsA])).toEqual([]);
    }
  });

  it("anonymous callers cannot execute posting functions or read ledger data", async () => {
    await expectDbError(
      db.rows(
        "anon",
        "select public.record_income($1, $2, 1, current_date, null, 'anon-key-123')",
        [wsA, bankA],
      ),
      /permission denied/,
    );
    await expectDbError(
      db.rows("anon", "select * from public.account_balances"),
      /permission denied/,
    );
  });

  it("clients cannot write ledger tables directly", async () => {
    await expectDbError(
      db.rows(
        { user: A },
        "insert into public.accounts (workspace_id, name, type, created_by) values ($1, 'x', 'bank', $2)",
        [wsA, A],
      ),
      /permission denied/,
    );
    await expectDbError(
      db.rows(
        { user: A },
        `insert into public.journal_entries (workspace_id, effective_date, event_type, idempotency_key, created_by)
         values ($1, current_date, 'income', 'client-key-1', $2)`,
        [wsA, A],
      ),
      /permission denied/,
    );
    await expectDbError(
      db.rows({ user: A }, "update public.accounts set name = 'renamed' where id = $1", [
        bankA,
      ]),
      /permission denied/,
    );
    await expectDbError(
      db.rows(
        { user: A },
        "select private.post_journal($1, $2, current_date, null, 'income', '[]'::jsonb, 'direct-key-1')",
        [wsA, A],
      ),
      /permission denied/,
    );
  });
});

describe("shared workspace roles", () => {
  let gBank: string;

  beforeAll(async () => {
    gBank = await createAccount(A, group, "bank", 10_000_00);
  });

  it("members can post but cannot create or archive accounts", async () => {
    await post(M, "record_expense", {
      p_workspace_id: group,
      p_funding_account_id: gBank,
      p_amount_paise: 100_00,
    });
    await expectDbError(createAccount(M, group, "cash", 0), /not authorized/);
    await expectDbError(
      rpc({ user: M }, "archive_account", { p_workspace_id: group, p_account_id: gBank }),
      /not authorized/,
    );
  });

  it("admins can create accounts", async () => {
    const id = await createAccount(B, group, "cash", 0);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("members can reverse only their own journals; admins can reverse any", async () => {
    const byOwner = await post(A, "record_expense", {
      p_workspace_id: group,
      p_funding_account_id: gBank,
      p_amount_paise: 1_00,
    });
    await expectDbError(
      rpc({ user: N }, "reverse_journal", {
        p_workspace_id: group,
        p_journal_id: byOwner,
        p_reason: "not mine",
        p_idempotency_key: key(),
      }),
      /only reverse journals they posted/,
    );
    await rpc({ user: B }, "reverse_journal", {
      p_workspace_id: group,
      p_journal_id: byOwner,
      p_reason: "admin correction",
      p_idempotency_key: key(),
    });

    const byMember = await post(N, "record_expense", {
      p_workspace_id: group,
      p_funding_account_id: gBank,
      p_amount_paise: 2_00,
    });
    await rpc({ user: N }, "reverse_journal", {
      p_workspace_id: group,
      p_journal_id: byMember,
      p_reason: "my mistake",
      p_idempotency_key: key(),
    });
  });

  it("a removed member can no longer post or read", async () => {
    await db.removeMember(group, N);
    await expectDbError(
      post(N, "record_expense", {
        p_workspace_id: group,
        p_funding_account_id: gBank,
        p_amount_paise: 1,
      }),
      /not authorized/,
    );
    expect(
      await db.rows(
        { user: N },
        "select * from public.accounts where workspace_id = $1",
        [group],
      ),
    ).toEqual([]);
  });

  it("every posting is audited without amounts or descriptions", async () => {
    const rows = await db.rows<{ metadata: Record<string, unknown> }>(
      "postgres",
      "select metadata from public.audit_logs where workspace_id = $1 and action = 'journal.posted'",
      [group],
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(Object.keys(r.metadata).sort()).toEqual(["event_type", "lines"]);
    }
  });
});
