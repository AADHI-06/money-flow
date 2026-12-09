import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { expectDbError, type Role, TestDb } from "./harness";

/** Phase 8 (ADR 0009): holdings, valuations and analytics that reconcile to the ledger. */
let db: TestDb;
let A: string, B: string, C: string, D: string;
let wsA: string;
let groceries: string, salary: string, fees: string, dividends: string;

const key = () => randomUUID();
const U = 1_000_000; // micro-units per unit

async function call<T = string>(role: Role, fn: string, args: Record<string, unknown>) {
  const names = Object.keys(args);
  const [row] = await db.rows<{ result: T }>(
    role,
    `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as result`,
    names.map((n) => args[n]),
  );
  return row!.result;
}

async function account(
  user: string,
  ws: string,
  type: string,
  opening = 0,
  date = "2026-09-01",
) {
  return call({ user }, "create_account", {
    p_workspace_id: ws,
    p_name: `${type} ${randomUUID().slice(0, 6)}`,
    p_type: type,
    p_opening_balance_paise: opening,
    p_opening_date: date,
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

async function category(slug: string) {
  const [row] = await db.rows<{ id: string }>(
    "postgres",
    "select id from public.categories where slug = $1",
    [slug],
  );
  return row!.id;
}

const holding = (user: string, ws: string, acct: string, idem = key()) =>
  call({ user }, "create_holding", {
    p_workspace_id: ws,
    p_account_id: acct,
    p_name: "Index fund",
    p_asset_class: "mutual_fund",
    p_idempotency_key: idem,
  });

const buy = (
  user: string,
  ws: string,
  h: string,
  from: string,
  units: number,
  amount: number,
  fee = 0,
  date = "2026-10-05",
  idem = key(),
) =>
  call({ user }, "buy_holding", {
    p_workspace_id: ws,
    p_holding_id: h,
    p_from_account_id: from,
    p_units_micro: units,
    p_amount_paise: amount,
    p_fees_paise: fee,
    p_effective_date: date,
    p_note: null,
    p_idempotency_key: idem,
  });

const sell = (
  user: string,
  ws: string,
  h: string,
  to: string,
  units: number,
  proceeds: number,
  date = "2026-11-10",
) =>
  call({ user }, "sell_holding", {
    p_workspace_id: ws,
    p_holding_id: h,
    p_to_account_id: to,
    p_units_micro: units,
    p_proceeds_paise: proceeds,
    p_effective_date: date,
    p_note: null,
    p_idempotency_key: key(),
  });

const reverse = (user: string, ws: string, journal: string, date = "2026-11-20") =>
  call({ user }, "reverse_journal", {
    p_workspace_id: ws,
    p_journal_id: journal,
    p_reason: "Mistake",
    p_idempotency_key: key(),
    p_effective_date: date,
  });

interface Position {
  holding_id: string;
  units_micro: string;
  cost_paise: string;
  first_bought_on: string | Date | null;
  realized_paise: string;
  income_paise: string;
  valuation_paise: string | null;
}

async function position(user: string, ws: string, h: string) {
  const rows = await db.rows<Position>(
    { user },
    "select * from public.holding_positions($1)",
    [ws],
  );
  return rows.find((r) => r.holding_id === h)!;
}

beforeAll(async () => {
  db = await TestDb.create();
  A = await db.createUser("ia-a@example.test");
  B = await db.createUser("ia-b@example.test");
  C = await db.createUser("ia-c@example.test");
  D = await db.createUser("ia-d@example.test");
  wsA = await db.personalWorkspaceId(A);
  groceries = await category("groceries");
  salary = await category("salary");
  fees = await category("fees_charges");
  dividends = await category("dividends");
});

afterAll(async () => {
  await db.close();
});

// ---------------------------------------------------------------------------
describe("holdings", () => {
  it("live in investment accounts; owners and admins set them up", async () => {
    const bank = await account(A, wsA, "bank", 100_000_00);
    await expectDbError(holding(A, wsA, bank), /investment account must be one of/);
    const inv = await account(A, wsA, "investment");
    const idem = key();
    const h = await holding(A, wsA, inv, idem);
    expect(await holding(A, wsA, inv, idem)).toBe(h);

    const ws = await db.createSharedWorkspace("group", A, [
      { userId: B, role: "admin" },
      { userId: C, role: "member" },
    ]);
    const pool = await account(A, ws, "bank", 50_000_00);
    const sharedInv = await account(A, ws, "investment");
    const sh = await holding(B, ws, sharedInv);
    await expectDbError(holding(C, ws, sharedInv), /not authorized/);
    // Members record entries and valuations, but don't adjust units.
    await buy(C, ws, sh, pool, 2 * U, 2_000_00);
    await expectDbError(
      call({ user: C }, "adjust_holding", {
        p_workspace_id: ws,
        p_holding_id: sh,
        p_units_change_micro: U,
        p_effective_date: "2026-10-06",
        p_reason: "Bonus",
        p_idempotency_key: key(),
      }),
      /not authorized/,
    );
    // Outsiders see nothing; nobody writes the tables directly.
    expect(
      await db.rows({ user: D }, "select * from public.holding_positions($1)", [ws]),
    ).toHaveLength(0);
    await expectDbError(
      db.rows(
        { user: A },
        "delete from public.investment_transactions where holding_id = $1",
        [sh],
      ),
      /permission denied/,
    );
  });

  it("a buy moves cash into the investment account; fees are an expense", async () => {
    const bank = await account(A, wsA, "bank", 100_000_00);
    const inv = await account(A, wsA, "investment");
    const h = await holding(A, wsA, inv);
    const idem = key();
    const j = await buy(A, wsA, h, bank, 10 * U, 10_000_00, 50_00, "2026-10-05", idem);
    expect(await buy(A, wsA, h, bank, 10 * U, 10_000_00, 50_00, "2026-10-05", idem)).toBe(
      j,
    );

    expect(await balance(bank)).toBe(100_000_00n - 10_050_00n);
    expect(await balance(inv)).toBe(10_000_00n);
    const [feeLine] = await db.rows<{ category_id: string; amount_paise: string }>(
      "postgres",
      "select category_id, amount_paise::text as amount_paise from public.ledger_entries where journal_id = $1 and nominal = 'expense'",
      [j],
    );
    expect(feeLine).toMatchObject({ category_id: fees, amount_paise: "5000" });
    const p = await position(A, wsA, h);
    expect(p).toMatchObject({ units_micro: String(10 * U), cost_paise: "1000000" });

    // The key can't be reused for another kind of entry.
    await expectDbError(
      call({ user: A }, "record_holding_income", {
        p_workspace_id: wsA,
        p_holding_id: h,
        p_to_account_id: bank,
        p_amount_paise: 1,
        p_income_type: "dividend",
        p_effective_date: "2026-10-05",
        p_note: null,
        p_idempotency_key: idem,
      }),
      /different operation/,
    );
  });

  it("sells at average cost, rounding half up, and books the gain", async () => {
    const bank = await account(A, wsA, "bank", 100_000_00);
    const inv = await account(A, wsA, "investment");
    const h = await holding(A, wsA, inv);
    await buy(A, wsA, h, bank, 10 * U, 1_000_00); // ₹100/unit
    await buy(A, wsA, h, bank, 5 * U, 600_00); // ₹120/unit → 15 units, ₹1,600
    await expectDbError(
      sell(A, wsA, h, bank, 16 * U, 1),
      /more units than this holding has/,
    );

    // 6 of 15 units: 1,600 × 6 / 15 = 640.00
    const s = await sell(A, wsA, h, bank, 6 * U, 900_00);
    const lines = await db.rows<{
      nominal: string | null;
      side: string;
      amount_paise: string;
    }>(
      "postgres",
      "select nominal, side, amount_paise::text as amount_paise from public.ledger_entries where journal_id = $1 order by line_no",
      [s],
    );
    expect(lines).toContainEqual({
      nominal: "investment_gain",
      side: "credit",
      amount_paise: "26000",
    });
    expect(await balance(inv)).toBe(960_00n);
    expect(await position(A, wsA, h)).toMatchObject({
      units_micro: String(9 * U),
      cost_paise: "96000",
      realized_paise: "26000",
    });

    // 1 of 9 units of ₹960 = 106.666… → 106.67 (half up).
    await sell(A, wsA, h, bank, U, 100_00);
    expect(await balance(inv)).toBe(960_00n - 106_67n);
    // Selling the rest takes exactly what is left, at a loss.
    await sell(A, wsA, h, bank, 8 * U, 800_00);
    expect(await balance(inv)).toBe(0n);
    expect(await position(A, wsA, h)).toMatchObject({
      units_micro: "0",
      cost_paise: "0",
    });
    // Realized: +260.00, −6.67, −53.33
    expect((await position(A, wsA, h)).realized_paise).toBe(
      String(260_00 - 6_67 - 53_33),
    );
  });

  it("refuses reversing a buy whose units were sold, until the sale is reversed", async () => {
    const bank = await account(A, wsA, "bank", 100_000_00);
    const inv = await account(A, wsA, "investment");
    const h = await holding(A, wsA, inv);
    const b = await buy(A, wsA, h, bank, 4 * U, 400_00);
    const s = await sell(A, wsA, h, bank, 3 * U, 330_00);
    await expectDbError(reverse(A, wsA, b), /reverse the sale first/);
    await reverse(A, wsA, s);
    await reverse(A, wsA, b);
    expect(await position(A, wsA, h)).toMatchObject({
      units_micro: "0",
      cost_paise: "0",
    });
    expect(await balance(inv)).toBe(0n);
    expect(await balance(bank)).toBe(100_000_00n);
  });

  it("records income, unit adjustments, valuations; archives only when empty", async () => {
    const bank = await account(A, wsA, "bank", 100_000_00);
    const inv = await account(A, wsA, "investment");
    const h = await holding(A, wsA, inv);
    await buy(A, wsA, h, bank, 10 * U, 1_000_00);

    const inc = await call({ user: A }, "record_holding_income", {
      p_workspace_id: wsA,
      p_holding_id: h,
      p_to_account_id: bank,
      p_amount_paise: 25_00,
      p_income_type: "dividend",
      p_effective_date: "2026-10-20",
      p_note: null,
      p_idempotency_key: key(),
    });
    const [line] = await db.rows<{ category_id: string }>(
      "postgres",
      "select category_id from public.ledger_entries where journal_id = $1 and nominal = 'income'",
      [inc],
    );
    expect(line!.category_id).toBe(dividends);

    const adjust = (units: number, reason = "Bonus 1:1") =>
      call({ user: A }, "adjust_holding", {
        p_workspace_id: wsA,
        p_holding_id: h,
        p_units_change_micro: units,
        p_effective_date: "2026-10-21",
        p_reason: reason,
        p_idempotency_key: key(),
      });
    await expectDbError(adjust(0), /must not be zero/);
    await expectDbError(adjust(-11 * U), /fewer than zero/);
    await expectDbError(adjust(-10 * U), /sell the units instead/);
    await expectDbError(adjust(U, " "), /reason/);
    await adjust(10 * U);
    expect(await balance(inv)).toBe(1_000_00n);

    await call({ user: A }, "add_valuation", {
      p_workspace_id: wsA,
      p_holding_id: h,
      p_valued_on: "2026-10-31",
      p_value_paise: 1_500_00,
      p_idempotency_key: key(),
    });
    expect(await position(A, wsA, h)).toMatchObject({
      units_micro: String(20 * U),
      cost_paise: "100000",
      income_paise: "2500",
      valuation_paise: "150000",
    });
    await expectDbError(
      db.rows(
        "postgres",
        "update public.investment_valuations set value_paise = 1 where holding_id = $1",
        [h],
      ),
      /cannot be changed/,
    );

    const archive = () =>
      call({ user: A }, "archive_holding", { p_workspace_id: wsA, p_holding_id: h });
    await expectDbError(archive(), /zero units/);
    await sell(A, wsA, h, bank, 20 * U, 1_500_00);
    await archive();
    await expectDbError(buy(A, wsA, h, bank, U, 1), /archived/);
  });
});

// ---------------------------------------------------------------------------
describe("analytics reconcile to the ledger", () => {
  let ws: string;
  let bank: string, cash: string, card: string, inv: string, h: string;

  const sumLedger = async (nominal: string, from: string, to: string) => {
    const [row] = await db.rows<{ total: string }>(
      "postgres",
      `select coalesce(sum(case
          when l.nominal in ('income', 'investment_gain', 'investment_loss')
            then case l.side when 'credit' then l.amount_paise else -l.amount_paise end
          else case l.side when 'debit' then l.amount_paise else -l.amount_paise end end), 0)::text as total
       from public.ledger_entries l join public.journal_entries j on j.id = l.journal_id
       where j.workspace_id = $1 and j.effective_date between $2 and $3
         and l.nominal = any (string_to_array($4, ',')::public.ledger_nominal[])`,
      [ws, from, to, nominal],
    );
    return BigInt(row!.total);
  };

  beforeAll(async () => {
    // A fresh group, so the figures are exact.
    ws = await db.createSharedWorkspace("group", A, [{ userId: B, role: "member" }]);
    bank = await account(A, ws, "bank", 50_000_00, "2026-09-01");
    cash = await account(A, ws, "cash", 1_000_00, "2026-09-01");
    card = await account(A, ws, "credit_card", 0, "2026-09-01");
    inv = await account(A, ws, "investment", 0, "2026-09-01");
    h = await holding(A, ws, inv);

    const post = (fn: string, args: Record<string, unknown>) =>
      call({ user: A }, fn, { p_workspace_id: ws, p_idempotency_key: key(), ...args });
    // October
    await post("record_income", {
      p_account_id: bank,
      p_amount_paise: 30_000_00,
      p_effective_date: "2026-10-01",
      p_description: "Pay",
      p_category_id: salary,
    });
    const shop = await post("record_expense", {
      p_funding_account_id: bank,
      p_amount_paise: 2_000_00,
      p_effective_date: "2026-10-03",
      p_description: "Shop",
      p_category_id: groceries,
    });
    await post("record_expense", {
      p_funding_account_id: card,
      p_amount_paise: 1_500_00,
      p_effective_date: "2026-10-04",
      p_description: "Card shop",
      p_category_id: null,
    });
    await post("record_transfer", {
      p_from_account_id: bank,
      p_to_account_id: cash,
      p_amount_paise: 500_00,
      p_effective_date: "2026-10-05",
      p_description: "ATM",
    });
    await buy(A, ws, h, bank, 10 * U, 5_000_00, 20_00, "2026-10-10");
    // November
    await post("pay_credit_card", {
      p_from_account_id: bank,
      p_card_account_id: card,
      p_amount_paise: 1_500_00,
      p_effective_date: "2026-11-02",
      p_description: "Card bill",
    });
    await post("record_refund", {
      p_original_journal_id: shop,
      p_amount_paise: 300_00,
      p_effective_date: "2026-11-03",
      p_description: null,
    });
    await sell(A, ws, h, bank, 4 * U, 2_400_00, "2026-11-15"); // basis 2,000 → gain 400
    // A mistake made in October, reversed in November.
    const oops = await post("record_expense", {
      p_funding_account_id: cash,
      p_amount_paise: 100_00,
      p_effective_date: "2026-10-20",
      p_description: "Oops",
      p_category_id: groceries,
    });
    await reverse(A, ws, oops, "2026-11-05");
  });

  it("flows per month match the ledger and the dashboard report", async () => {
    const rows = await db.rows<{
      bucket_start: string | Date;
      income_paise: string;
      expense_paise: string;
      investment_gain_paise: string;
    }>(
      { user: B },
      "select bucket_start::text as bucket_start, income_paise, expense_paise, investment_gain_paise from public.analytics_flows($1, $2, $3, 'month')",
      [ws, "2026-09-01", "2026-11-30"],
    );
    expect(rows.map((r) => r.bucket_start)).toEqual([
      "2026-09-01",
      "2026-10-01",
      "2026-11-01",
    ]);
    expect(rows.map((r) => r.income_paise)).toEqual(["0", "3000000", "0"]);
    // Oct: 2,000 + 1,500 + 20 fee + 100 oops; Nov: −300 refund − 100 reversal.
    expect(rows.map((r) => r.expense_paise)).toEqual(["0", "362000", "-40000"]);
    expect(rows.map((r) => r.investment_gain_paise)).toEqual(["0", "0", "40000"]);

    for (const [from, to, i] of [
      ["2026-10-01", "2026-10-31", 1],
      ["2026-11-01", "2026-11-30", 2],
    ] as const) {
      expect(BigInt(rows[i]!.income_paise)).toBe(await sumLedger("income", from, to));
      expect(BigInt(rows[i]!.expense_paise)).toBe(await sumLedger("expense", from, to));
      expect(BigInt(rows[i]!.investment_gain_paise)).toBe(
        await sumLedger("investment_gain,investment_loss", from, to),
      );
    }
    const dash = await db.rows<{ income_paise: string; expense_paise: string }>(
      { user: B },
      "select * from public.cash_flow_by_month($1, $2, $3)",
      [ws, "2026-10-01", "2026-11-30"],
    );
    expect(dash.map((d) => d.expense_paise)).toEqual(["362000", "-40000"]);

    // Weekly and daily groups add up to the same totals.
    for (const bucket of ["day", "week", "year"]) {
      const g = await db.rows<{ income_paise: string; expense_paise: string }>(
        { user: B },
        "select * from public.analytics_flows($1, $2, $3, $4)",
        [ws, "2026-10-01", "2026-11-30", bucket],
      );
      expect(g.reduce((s, r) => s + BigInt(r.expense_paise), 0n)).toBe(322_000n);
    }
    await expectDbError(
      db.rows({ user: B }, "select * from public.analytics_flows($1, $2, $3, 'day')", [
        ws,
        "2025-01-01",
        "2026-11-30",
      ]),
      /too many groups/,
    );
    await expectDbError(
      db.rows({ user: B }, "select * from public.analytics_flows($1, $2, $3, 'hour')", [
        ws,
        "2026-10-01",
        "2026-11-30",
      ]),
      /day, week, month or year/,
    );
    // Outsiders get empty groups, never another workspace's figures.
    const outsider = await db.rows<{ expense_paise: string }>(
      { user: D },
      "select * from public.analytics_flows($1, $2, $3, 'month')",
      [ws, "2026-10-01", "2026-11-30"],
    );
    expect(outsider.every((r) => r.expense_paise === "0")).toBe(true);
  });

  it("categories and accounts add up to the totals", async () => {
    const cats = await db.rows<{
      kind: string;
      category_id: string | null;
      amount_paise: string;
    }>({ user: B }, "select * from public.analytics_by_category($1, $2, $3)", [
      ws,
      "2026-10-01",
      "2026-11-30",
    ]);
    const total = (kind: string) =>
      cats
        .filter((c) => c.kind === kind)
        .reduce((s, c) => s + BigInt(c.amount_paise), 0n);
    expect(total("expense")).toBe(await sumLedger("expense", "2026-10-01", "2026-11-30"));
    expect(total("income")).toBe(30_000_00n);
    const by = (id: string | null) =>
      cats.find((c) => c.kind === "expense" && c.category_id === id);
    expect(by(groceries)!.amount_paise).toBe(String(2_000_00 - 300_00)); // oops and its reversal net 0
    expect(by(null)!.amount_paise).toBe("150000");
    expect(by(fees)!.amount_paise).toBe("2000");

    const accts = await db.rows<{
      account_id: string | null;
      income_paise: string;
      expense_paise: string;
    }>({ user: B }, "select * from public.analytics_by_account($1, $2, $3)", [
      ws,
      "2026-10-01",
      "2026-11-30",
    ]);
    const sum = (k: "income_paise" | "expense_paise") =>
      accts.reduce((s, a) => s + BigInt(a[k]), 0n);
    expect(sum("expense_paise")).toBe(322_000n);
    expect(sum("income_paise")).toBe(30_000_00n);
    const acct = (id: string) => accts.find((a) => a.account_id === id)!;
    expect(acct(card).expense_paise).toBe("150000");
    expect(acct(bank).expense_paise).toBe(String(2_000_00 + 20_00 - 300_00));
    expect(acct(cash).expense_paise).toBe("0");
  });

  it("net worth at cost equals account balances; market value uses fresh valuations", async () => {
    type NW = {
      month_end: string;
      investments_paise: string;
      net_worth_paise: string;
      investments_market_paise: string;
      net_worth_market_paise: string;
    };
    const series = () =>
      db.rows<NW>(
        { user: B },
        "select month_end::text as month_end, investments_paise, net_worth_paise, investments_market_paise, net_worth_market_paise from public.net_worth_series($1, $2, $3)",
        [ws, "2026-08-01", "2026-11-30"],
      );
    let rows = await series();
    expect(rows.map((r) => r.month_end)).toEqual([
      "2026-08-31",
      "2026-09-30",
      "2026-10-31",
      "2026-11-30",
    ]);
    expect(rows[0]!.net_worth_paise).toBe("0");
    expect(rows[1]!.net_worth_paise).toBe(String(51_000_00));

    // Latest month = today's balances (nothing is dated after November).
    const balances = await db.rows<{ type: string; balance_paise: string }>(
      { user: B },
      "select type, balance_paise from public.account_balances where workspace_id = $1",
      [ws],
    );
    const liab = new Set(["credit_card", "loan", "other_liability"]);
    const expected = balances.reduce(
      (s, b) =>
        s + (liab.has(b.type) ? -BigInt(b.balance_paise) : BigInt(b.balance_paise)),
      0n,
    );
    expect(BigInt(rows[3]!.net_worth_paise)).toBe(expected);
    expect(rows[3]!.investments_paise).toBe(String(await balance(inv)));
    // October: 51,000 + 30,000 − 2,000 − 1,500 (card owed) − 20 fee − 100 oops.
    expect(rows[2]!.net_worth_paise).toBe(String(77_380_00));
    // No valuation yet: market = cost.
    expect(rows[3]!.net_worth_market_paise).toBe(rows[3]!.net_worth_paise);

    // A valuation after the last movement counts; 6 units worth ₹3,600 vs cost ₹3,000.
    const value = (on: string, paise: number) =>
      call({ user: B }, "add_valuation", {
        p_workspace_id: ws,
        p_holding_id: h,
        p_valued_on: on,
        p_value_paise: paise,
        p_idempotency_key: key(),
      });
    await value("2026-11-20", 3_600_00);
    // One dated before the sale is stale for November but fresh for October.
    await value("2026-10-31", 5_500_00);
    rows = await series();
    expect(rows[3]!.investments_market_paise).toBe("360000");
    expect(
      BigInt(rows[3]!.net_worth_market_paise) - BigInt(rows[3]!.net_worth_paise),
    ).toBe(600_00n);
    expect(rows[2]!.investments_market_paise).toBe("550000");
    expect(rows[2]!.investments_paise).toBe("500000");
  });
});
