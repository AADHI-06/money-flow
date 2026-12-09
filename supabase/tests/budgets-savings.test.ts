import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { expectDbError, type Role, TestDb } from "./harness";

/** Phase 6 (ADR 0007): budgets and savings goals. */
let db: TestDb;
let A: string, B: string, C: string, D: string;
let wsA: string, wsB: string;
let bankA: string, cashA: string, cardA: string, loanA: string, investA: string;
let groceries: string, food: string, transport: string;

const key = () => randomUUID();
const iso = (d: Date) => d.toISOString().slice(0, 10);
const now = new Date();
const today = iso(now);
const monthStart = iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
const prevMonthStart = iso(
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)),
);
const prevMonthDay = iso(
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15)),
);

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

const expense = (
  user: string,
  ws: string,
  from: string,
  amount: number,
  category: string | null,
  date = today,
) =>
  call({ user }, "record_expense", {
    p_workspace_id: ws,
    p_funding_account_id: from,
    p_amount_paise: amount,
    p_effective_date: date,
    p_description: "Spend",
    p_idempotency_key: key(),
    p_category_id: category,
  });

const reverse = (user: string, ws: string, journal: string, date = today) =>
  call({ user }, "reverse_journal", {
    p_workspace_id: ws,
    p_journal_id: journal,
    p_reason: "Mistake",
    p_idempotency_key: key(),
    p_effective_date: date,
  });

type Limit = { category_id: string; limit_paise: string };
const limit = (category_id: string, paise: number): Limit => ({
  category_id,
  limit_paise: String(paise),
});

const createBudget = (
  user: string,
  ws: string,
  opts: {
    overall?: number | null;
    categories?: Limit[];
    period?: "monthly" | "custom";
    starts?: string;
    ends?: string | null;
    warn?: number;
    idem?: string;
  } = {},
) =>
  call({ user }, "create_budget", {
    p_workspace_id: ws,
    p_name: "Monthly",
    p_period: opts.period ?? "monthly",
    p_starts_on: opts.starts ?? prevMonthStart,
    p_ends_on: opts.ends ?? null,
    p_overall_limit_paise: opts.overall === undefined ? 10_000_00 : opts.overall,
    p_warn_at_percent: opts.warn ?? 80,
    p_categories: JSON.stringify(opts.categories ?? []),
    p_idempotency_key: opts.idem ?? key(),
  });

interface ProgressRow {
  budget_id: string;
  period_start: string | Date;
  category_id: string | null;
  limit_paise: string | null;
  used_paise: string;
  remaining_paise: string | null;
  utilization_bp: number | null;
  state: string | null;
}

async function progress(user: string, ws: string, budget: string, on = today) {
  const rows = await db.rows<ProgressRow>(
    { user },
    "select * from public.budget_progress($1, $2, $3)",
    [ws, on, budget],
  );
  const byCategory = (id: string | null) => rows.find((r) => r.category_id === id)!;
  return { rows, overall: byCategory(null), category: byCategory };
}

const used = async (user: string, ws: string, budget: string, on = today) =>
  BigInt((await progress(user, ws, budget, on)).overall.used_paise);

async function flows(user: string, ws: string) {
  const rows = await db.rows<{ income_paise: string; expense_paise: string }>(
    { user },
    "select * from public.cash_flow_by_month($1, $2, $3)",
    [ws, today, today],
  );
  return BigInt(rows[0]?.expense_paise ?? "0");
}

/** Group: A owner, B admin, C member. */
const group = () =>
  db.createSharedWorkspace("group", A, [
    { userId: B, role: "admin" },
    { userId: C, role: "member" },
  ]);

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
  A = await db.createUser("bs-a@example.test");
  B = await db.createUser("bs-b@example.test");
  C = await db.createUser("bs-c@example.test");
  D = await db.createUser("bs-d@example.test");
  wsA = await db.personalWorkspaceId(A);
  wsB = await db.personalWorkspaceId(B);
  bankA = await account(A, wsA, "bank", 1_000_000_00);
  cashA = await account(A, wsA, "cash", 0);
  cardA = await account(A, wsA, "credit_card", 0);
  loanA = await account(A, wsA, "loan", 100_000_00);
  investA = await account(A, wsA, "investment", 0);
  groceries = await category("groceries");
  food = await category("food_dining");
  transport = await category("transport");
});

afterAll(async () => {
  await db.close();
});

// ---------------------------------------------------------------------------
describe("budgets: setup and permissions", () => {
  it("needs a limit, a valid period and a valid threshold", async () => {
    await expectDbError(
      createBudget(A, wsA, { overall: null }),
      /needs an overall limit or at least one category limit/,
    );
    await expectDbError(
      createBudget(A, wsA, { starts: prevMonthDay }),
      /starts on the first day of a month/,
    );
    await expectDbError(
      createBudget(A, wsA, { period: "custom", starts: today, ends: prevMonthDay }),
      /needs a start and end date/,
    );
    await expectDbError(createBudget(A, wsA, { warn: 0 }), /warning threshold/);
    await expectDbError(
      createBudget(A, wsA, { categories: [limit(groceries, 1), limit(groceries, 2)] }),
      /only once/,
    );
    const income = await db.rows<{ id: string }>(
      "postgres",
      "select id from public.categories where kind = 'income' limit 1",
    );
    await expectDbError(
      createBudget(A, wsA, { categories: [limit(income[0]!.id, 100)] }),
      /must be expense categories/,
    );
  });

  it("is idempotent and audited", async () => {
    const idem = key();
    const first = await createBudget(A, wsA, { idem });
    expect(await createBudget(A, wsA, { idem })).toBe(first);
    const audit = await db.rows(
      "postgres",
      "select 1 from public.audit_logs where entity_id = $1 and action = 'budget.created'",
      [first],
    );
    expect(audit).toHaveLength(1);
  });

  it("owners and admins manage shared budgets; members only read", async () => {
    const ws = await group();
    const budget = await createBudget(B, ws);
    await expectDbError(createBudget(C, ws), /not authorized/);
    await expectDbError(
      call({ user: C }, "archive_budget", { p_workspace_id: ws, p_budget_id: budget }),
      /not authorized/,
    );
    expect((await progress(C, ws, budget)).rows.length).toBeGreaterThan(0);
    // Outsiders see nothing; nobody writes the tables directly.
    expect(
      await db.rows({ user: D }, "select * from public.budgets where id = $1", [budget]),
    ).toHaveLength(0);
    expect((await progress(D, ws, budget)).rows).toHaveLength(0);
    await expectDbError(
      db.rows({ user: A }, "update public.budgets set name = 'x' where id = $1", [
        budget,
      ]),
      /permission denied/,
    );
    await expectDbError(
      db.rows(
        { user: A },
        "insert into public.budget_categories (budget_id, workspace_id, category_id, limit_paise) values ($1, $2, $3, 1)",
        [budget, ws, groceries],
      ),
      /permission denied/,
    );
  });

  it("a category from another workspace is refused", async () => {
    const other = await call({ user: B }, "create_category", {
      p_workspace_id: wsB,
      p_name: `Pets ${randomUUID().slice(0, 4)}`,
      p_kind: "expense",
    });
    await expectDbError(
      createBudget(A, wsA, { categories: [limit(other, 100)] }),
      /must be expense categories/,
    );
  });
});

// ---------------------------------------------------------------------------
describe("budgets: what counts as spending", () => {
  it("counts only expense lines: transfers, card bills, loan principal and investments are excluded", async () => {
    const budget = await createBudget(A, wsA, { overall: 1_000_000_00 });
    const before = await used(A, wsA, budget);

    const run = (fn: string, args: Record<string, unknown>) =>
      call({ user: A }, fn, {
        p_workspace_id: wsA,
        p_effective_date: today,
        p_description: fn,
        p_idempotency_key: key(),
        ...args,
      });
    await run("record_transfer", {
      p_from_account_id: bankA,
      p_to_account_id: cashA,
      p_amount_paise: 5_000_00,
    });
    await expense(A, wsA, cardA, 1_000_00, groceries); // card purchase: counts
    await run("pay_credit_card", {
      p_from_account_id: bankA,
      p_card_account_id: cardA,
      p_amount_paise: 1_000_00,
    });
    await run("record_loan_repayment", {
      p_from_account_id: bankA,
      p_loan_account_id: loanA,
      p_principal_paise: 4_000_00,
      p_interest_paise: 300_00,
      p_fees_paise: 0,
    });
    await run("record_investment_purchase", {
      p_from_account_id: bankA,
      p_investment_account_id: investA,
      p_amount_paise: 9_000_00,
      p_fees_paise: 50_00,
    });
    await run("record_income", { p_account_id: bankA, p_amount_paise: 20_000_00 });

    // Card purchase + loan interest + investment fees.
    expect((await used(A, wsA, budget)) - before).toBe(1_000_00n + 300_00n + 50_00n);
  });

  it("category limits include subcategories; uncategorised counts only overall; refunds reduce", async () => {
    const snacks = await call({ user: A }, "create_category", {
      p_workspace_id: wsA,
      p_name: `Snacks ${randomUUID().slice(0, 4)}`,
      p_kind: "expense",
      p_parent_id: food,
    });
    const budget = await createBudget(A, wsA, {
      overall: 1_000_000_00,
      categories: [
        limit(food, 1_000_00),
        limit(snacks, 200_00),
        limit(transport, 500_00),
      ],
    });
    const base = await progress(A, wsA, budget);

    await expense(A, wsA, bankA, 300_00, food);
    await expense(A, wsA, bankA, 150_00, snacks);
    await expense(A, wsA, bankA, 70_00, null);
    const taxi = await expense(A, wsA, bankA, 400_00, transport);
    await call({ user: A }, "record_refund", {
      p_workspace_id: wsA,
      p_original_journal_id: taxi,
      p_amount_paise: 100_00,
      p_effective_date: today,
      p_description: null,
      p_idempotency_key: key(),
    });

    const p = await progress(A, wsA, budget);
    const delta = (id: string | null) =>
      BigInt(p.category(id).used_paise) - BigInt(base.category(id).used_paise);
    expect(delta(food)).toBe(450_00n);
    expect(delta(snacks)).toBe(150_00n);
    expect(delta(transport)).toBe(300_00n);
    expect(delta(null)).toBe(300_00n + 150_00n + 70_00n + 300_00n);
    expect(p.rows).toHaveLength(4);
  });

  it("reports under, warning and over with utilization in basis points", async () => {
    const own = await call({ user: A }, "create_category", {
      p_workspace_id: wsA,
      p_name: `Hobby ${randomUUID().slice(0, 4)}`,
      p_kind: "expense",
    });
    const budget = await createBudget(A, wsA, {
      overall: null,
      categories: [limit(own, 1_000_00)],
      warn: 75,
    });
    const row = async () => (await progress(A, wsA, budget)).category(own);

    expect(await row()).toMatchObject({
      used_paise: "0",
      utilization_bp: 0,
      state: "under",
    });
    await expense(A, wsA, bankA, 749_99, own);
    expect(await row()).toMatchObject({ utilization_bp: 7499, state: "under" });
    await expense(A, wsA, bankA, 1, own);
    expect(await row()).toMatchObject({ utilization_bp: 7500, state: "warning" });
    await expense(A, wsA, bankA, 250_00, own);
    expect(await row()).toMatchObject({
      utilization_bp: 10000,
      state: "warning",
      remaining_paise: "0",
    });
    await expense(A, wsA, bankA, 1, own);
    expect(await row()).toMatchObject({
      utilization_bp: 10000,
      state: "over",
      remaining_paise: "-1",
    });
    // Overall row without an overall limit: spending only.
    const { overall } = await progress(A, wsA, budget);
    expect(overall).toMatchObject({
      limit_paise: null,
      state: null,
      utilization_bp: null,
    });
  });

  it("Q1 (a): a reversed transaction and its reversal both drop out, across months", async () => {
    const own = await call({ user: A }, "create_category", {
      p_workspace_id: wsA,
      p_name: `Q1 ${randomUUID().slice(0, 4)}`,
      p_kind: "expense",
    });
    const budget = await createBudget(A, wsA, {
      overall: null,
      categories: [limit(own, 10_000_00)],
    });
    const spent = async (on: string) =>
      BigInt((await progress(A, wsA, budget, on)).category(own).used_paise);

    const old = await expense(A, wsA, bankA, 2_000_00, own, prevMonthDay);
    const kept = await expense(A, wsA, bankA, 500_00, own, today);
    expect(await spent(prevMonthDay)).toBe(2_000_00n);
    await reverse(A, wsA, old, today);
    expect(await spent(prevMonthDay)).toBe(0n);
    expect(await spent(today)).toBe(500_00n);

    // A refunded then reversed expense: the refund must be reversed first and
    // then everything drops out.
    const refund = await call({ user: A }, "record_refund", {
      p_workspace_id: wsA,
      p_original_journal_id: kept,
      p_amount_paise: 100_00,
      p_effective_date: today,
      p_description: null,
      p_idempotency_key: key(),
    });
    expect(await spent(today)).toBe(400_00n);
    await reverse(A, wsA, refund);
    await reverse(A, wsA, kept);
    expect(await spent(today)).toBe(0n);
  });

  it("monthly budgets reset each month (no rollover); custom budgets cover their range", async () => {
    const own = await call({ user: A }, "create_category", {
      p_workspace_id: wsA,
      p_name: `Range ${randomUUID().slice(0, 4)}`,
      p_kind: "expense",
    });
    await expense(A, wsA, bankA, 600_00, own, prevMonthDay);
    await expense(A, wsA, bankA, 100_00, own, today);

    const monthly = await createBudget(A, wsA, {
      overall: null,
      categories: [limit(own, 500_00)],
    });
    const last = (await progress(A, wsA, monthly, prevMonthDay)).category(own);
    const now_ = (await progress(A, wsA, monthly, today)).category(own);
    expect(last).toMatchObject({ used_paise: "60000", state: "over" });
    expect(now_).toMatchObject({
      used_paise: "10000",
      remaining_paise: "40000",
      state: "under",
    });
    // As text: drivers may return DATE as a local-time Date object.
    const [period] = await db.rows<{ start: string }>(
      { user: A },
      "select period_start::text as start from public.budget_progress($1, $2, $3) limit 1",
      [wsA, today, monthly],
    );
    expect(period!.start).toBe(monthStart);

    const custom = await createBudget(A, wsA, {
      period: "custom",
      starts: prevMonthStart,
      ends: today,
      overall: null,
      categories: [limit(own, 1_000_00)],
    });
    expect((await progress(A, wsA, custom, prevMonthDay)).category(own).used_paise).toBe(
      "70000",
    );
  });

  it("shared budgets count split expenses in full; the payer's Personal budget does not", async () => {
    const ws = await group();
    const shared = await createBudget(A, ws, { overall: 10_000_00 });
    const personal = await createBudget(A, wsA, { overall: 1_000_000_00 });
    const before = await used(A, wsA, personal);
    await call({ user: A }, "record_split_expense", {
      p_workspace_id: ws,
      p_payer_id: A,
      p_amount_paise: 900_00,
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
      p_source_account_id: bankA,
    });
    expect(await used(C, ws, shared)).toBe(900_00n);
    expect(await used(A, wsA, personal)).toBe(before);
  });
});

// ---------------------------------------------------------------------------
describe("budgets: edits and archiving", () => {
  it("edits apply to every period, are audited, and archived budgets stop", async () => {
    const budget = await createBudget(A, wsA, {
      overall: 100_00,
      categories: [limit(groceries, 50_00)],
    });
    await call({ user: A }, "update_budget", {
      p_workspace_id: wsA,
      p_budget_id: budget,
      p_name: "Renamed",
      p_overall_limit_paise: null,
      p_warn_at_percent: 90,
      p_categories: JSON.stringify([limit(transport, 70_00)]),
    });
    const p = await progress(A, wsA, budget, prevMonthDay);
    expect(p.overall.limit_paise).toBeNull();
    expect(p.rows.map((r) => r.category_id)).toEqual([null, transport]);
    expect(p.category(transport).limit_paise).toBe("7000");

    await expectDbError(
      call({ user: A }, "update_budget", {
        p_workspace_id: wsA,
        p_budget_id: budget,
        p_name: "Empty",
        p_overall_limit_paise: null,
        p_warn_at_percent: 90,
        p_categories: "[]",
      }),
      /needs an overall limit/,
    );

    await call({ user: A }, "archive_budget", {
      p_workspace_id: wsA,
      p_budget_id: budget,
    });
    await call({ user: A }, "archive_budget", {
      p_workspace_id: wsA,
      p_budget_id: budget,
    });
    const active = await db.rows<ProgressRow>(
      { user: A },
      "select * from public.budget_progress($1, $2)",
      [wsA, today],
    );
    expect(active.some((r) => r.budget_id === budget)).toBe(false);
    await expectDbError(
      call({ user: A }, "update_budget", {
        p_workspace_id: wsA,
        p_budget_id: budget,
        p_name: "Again",
        p_overall_limit_paise: 1,
        p_warn_at_percent: 80,
        p_categories: "[]",
      }),
      /archived/,
    );
    const audit = await db.rows<{ action: string }>(
      "postgres",
      "select action from public.audit_logs where entity_id = $1 order by created_at",
      [budget],
    );
    expect(audit.map((a) => a.action)).toEqual([
      "budget.created",
      "budget.updated",
      "budget.archived",
    ]);
  });

  it("an archived category stays on a budget but cannot be newly added", async () => {
    const own = await call({ user: A }, "create_category", {
      p_workspace_id: wsA,
      p_name: `Old ${randomUUID().slice(0, 4)}`,
      p_kind: "expense",
    });
    const budget = await createBudget(A, wsA, { categories: [limit(own, 100_00)] });
    await call({ user: A }, "archive_category", {
      p_workspace_id: wsA,
      p_category_id: own,
    });
    const update = (categories: Limit[]) =>
      call({ user: A }, "update_budget", {
        p_workspace_id: wsA,
        p_budget_id: budget,
        p_name: "Kept",
        p_overall_limit_paise: 10_000_00,
        p_warn_at_percent: 80,
        p_categories: JSON.stringify(categories),
      });
    await update([limit(own, 200_00)]);
    const fresh = await createBudget(A, wsA);
    await expectDbError(
      call({ user: A }, "update_budget", {
        p_workspace_id: wsA,
        p_budget_id: fresh,
        p_name: "New",
        p_overall_limit_paise: 10_000_00,
        p_warn_at_percent: 80,
        p_categories: JSON.stringify([limit(own, 1)]),
      }),
      /category is archived/,
    );
  });
});

// ---------------------------------------------------------------------------
const createGoal = (user: string, ws: string, accountId: string, target = 10_000_00) =>
  call({ user }, "create_goal", {
    p_workspace_id: ws,
    p_name: "Trip",
    p_target_paise: target,
    p_target_date: null,
    p_account_id: accountId,
    p_idempotency_key: key(),
  });

const deposit = (
  user: string,
  ws: string,
  goal: string,
  amount: number,
  from: { p_from_account_id?: string; p_personal_account_id?: string },
  idem = key(),
) =>
  call({ user }, "deposit_to_goal", {
    p_workspace_id: ws,
    p_goal_id: goal,
    p_amount_paise: amount,
    p_effective_date: today,
    p_note: null,
    p_idempotency_key: idem,
    ...from,
  });

const withdraw = (user: string, ws: string, goal: string, to: string, amount: number) =>
  call({ user }, "withdraw_from_goal", {
    p_workspace_id: ws,
    p_goal_id: goal,
    p_to_account_id: to,
    p_amount_paise: amount,
    p_effective_date: today,
    p_note: null,
    p_idempotency_key: key(),
  });

interface GoalRow {
  goal_id: string;
  saved_paise: string;
  deposited_paise: string;
  withdrawn_paise: string;
  account_balance_paise: string;
  account_saved_paise: string;
}

async function goal(user: string, ws: string, id: string) {
  const rows = await db.rows<GoalRow>(
    { user },
    "select * from public.savings_goal_progress($1)",
    [ws],
  );
  return rows.find((r) => r.goal_id === id);
}

describe("savings goals: Personal", () => {
  it("a deposit is a transfer: balances move, nothing is spending", async () => {
    const savings = await account(A, wsA, "bank", 0);
    const trip = await createGoal(A, wsA, savings);
    const spentBefore = await flows(A, wsA);
    const bankBefore = await balance(bankA);

    const journal = await deposit(A, wsA, trip, 2_500_00, { p_from_account_id: bankA });
    const [j] = await db.rows<{ event_type: string }>(
      "postgres",
      "select event_type from public.journal_entries where id = $1",
      [journal],
    );
    expect(j!.event_type).toBe("transfer");
    expect(await balance(savings)).toBe(2_500_00n);
    expect(await balance(bankA)).toBe(bankBefore - 2_500_00n);
    expect(await flows(A, wsA)).toBe(spentBefore);
    expect(await goal(A, wsA, trip)).toMatchObject({
      saved_paise: "250000",
      deposited_paise: "250000",
      withdrawn_paise: "0",
      account_balance_paise: "250000",
    });
  });

  it("deposits are idempotent and validated", async () => {
    const savings = await account(A, wsA, "bank", 0);
    const trip = await createGoal(A, wsA, savings);
    const idem = key();
    const first = await deposit(A, wsA, trip, 100_00, { p_from_account_id: bankA }, idem);
    expect(await deposit(A, wsA, trip, 100_00, { p_from_account_id: bankA }, idem)).toBe(
      first,
    );
    expect((await goal(A, wsA, trip))!.saved_paise).toBe("10000");

    await expectDbError(
      deposit(A, wsA, trip, 1, { p_from_account_id: savings }),
      /different account/,
    );
    await expectDbError(deposit(A, wsA, trip, 1, {}), /choose one account/);
    await expectDbError(
      deposit(A, wsA, trip, 1, { p_personal_account_id: bankA }),
      /choose one account/,
    );
    await expectDbError(createGoal(A, wsA, cardA), /savings account must be one of/);
  });

  it("withdrawals are capped at what the goal holds; reversals keep progress non-negative", async () => {
    const savings = await account(A, wsA, "bank", 0);
    const trip = await createGoal(A, wsA, savings);
    const dep = await deposit(A, wsA, trip, 1_000_00, { p_from_account_id: bankA });
    await expectDbError(
      withdraw(A, wsA, trip, bankA, 1_000_01),
      /cannot be more than the goal holds/,
    );
    const wd = await withdraw(A, wsA, trip, bankA, 600_00);
    expect((await goal(A, wsA, trip))!.saved_paise).toBe("40000");

    // Reversing the deposit would leave the goal at -₹600.
    await expectDbError(reverse(A, wsA, dep), /reverse the withdrawal first/);
    await reverse(A, wsA, wd);
    expect((await goal(A, wsA, trip))!.saved_paise).toBe("100000");
    await reverse(A, wsA, dep);
    expect(await goal(A, wsA, trip)).toMatchObject({
      saved_paise: "0",
      deposited_paise: "0",
    });
    expect(await balance(savings)).toBe(0n);
  });

  it("completed goals take no deposits but allow withdrawals; goal movements are append-only", async () => {
    const savings = await account(A, wsA, "bank", 0);
    const trip = await createGoal(A, wsA, savings, 500_00);
    await deposit(A, wsA, trip, 500_00, { p_from_account_id: bankA });
    await call({ user: A }, "set_goal_status", {
      p_workspace_id: wsA,
      p_goal_id: trip,
      p_status: "completed",
    });
    await expectDbError(
      deposit(A, wsA, trip, 1, { p_from_account_id: bankA }),
      /not taking deposits/,
    );
    await withdraw(A, wsA, trip, bankA, 500_00);
    await expectDbError(
      call({ user: A }, "update_goal", {
        p_workspace_id: wsA,
        p_goal_id: trip,
        p_name: "x",
        p_target_paise: 1,
        p_target_date: null,
      }),
      /only an active goal/,
    );
    await call({ user: A }, "set_goal_status", {
      p_workspace_id: wsA,
      p_goal_id: trip,
      p_status: "archived",
    });
    await expectDbError(
      call({ user: A }, "set_goal_status", {
        p_workspace_id: wsA,
        p_goal_id: trip,
        p_status: "active",
      }),
      /only be completed or archived/,
    );
    await expectDbError(
      db.rows("postgres", "delete from public.savings_contributions where goal_id = $1", [
        trip,
      ]),
      /append-only/,
    );
    const audit = await db.rows<{ action: string }>(
      "postgres",
      "select action from public.audit_logs where entity_id = $1 order by created_at",
      [trip],
    );
    expect(audit.map((a) => a.action)).toEqual([
      "goal.created",
      "goal.deposit",
      "goal.completed",
      "goal.withdrawal",
      "goal.archived",
    ]);
  });

  it("goals sharing an account report what they hold together", async () => {
    const savings = await account(A, wsA, "bank", 0);
    const g1 = await createGoal(A, wsA, savings);
    const g2 = await createGoal(A, wsA, savings);
    await deposit(A, wsA, g1, 300_00, { p_from_account_id: bankA });
    await deposit(A, wsA, g2, 200_00, { p_from_account_id: bankA });
    // Spending straight from the savings account leaves less than the goals hold.
    await expense(A, wsA, savings, 100_00, null);
    expect(await goal(A, wsA, g1)).toMatchObject({
      saved_paise: "30000",
      account_saved_paise: "50000",
      account_balance_paise: "40000",
    });
  });
});

describe("savings goals: shared spaces", () => {
  it("members deposit from pooled accounts or their own Personal account (Q4)", async () => {
    const ws = await group();
    const pool = await account(A, ws, "bank", 0);
    const savings = await account(A, ws, "bank", 0);
    const bankC = await account(C, await db.personalWorkspaceId(C), "bank", 5_000_00);
    await call({ user: A }, "record_contribution", {
      p_workspace_id: ws,
      p_pooled_account_id: pool,
      p_amount_paise: 1_000_00,
      p_effective_date: today,
      p_description: null,
      p_idempotency_key: key(),
    });
    await expectDbError(createGoal(C, ws, savings), /not authorized/);
    const fund = await createGoal(B, ws, savings);

    await deposit(C, ws, fund, 400_00, { p_from_account_id: pool });
    const viaPersonal = await deposit(C, ws, fund, 1_000_00, {
      p_personal_account_id: bankC,
    });
    expect(await goal(A, ws, fund)).toMatchObject({ saved_paise: "140000" });
    expect(await balance(bankC)).toBe(4_000_00n);
    const [j] = await db.rows<{ event_type: string }>(
      "postgres",
      "select event_type from public.journal_entries where id = $1",
      [viaPersonal],
    );
    expect(j!.event_type).toBe("contribution");
    const members = await db.rows<{ member_id: string; amount_paise: string }>(
      { user: A },
      "select member_id, amount_paise::text from public.savings_contributions where goal_id = $1 order by created_at",
      [fund],
    );
    expect(members.map((m) => m.member_id)).toEqual([C, C]);

    // Only C can reverse the Personal deposit (ADR 0005 Q2), as a pair.
    await expectDbError(
      call({ user: A }, "reverse_contribution", {
        p_workspace_id: ws,
        p_journal_id: viaPersonal,
        p_reason: "x",
        p_idempotency_key: key(),
      }),
      /only the contributor/,
    );
    await call({ user: C }, "reverse_contribution", {
      p_workspace_id: ws,
      p_journal_id: viaPersonal,
      p_reason: "Wrong account",
      p_idempotency_key: key(),
    });
    expect((await goal(A, ws, fund))!.saved_paise).toBe("40000");
    expect(await balance(bankC)).toBe(5_000_00n);

    // Members withdraw to a pooled account; outsiders see nothing.
    await withdraw(C, ws, fund, pool, 100_00);
    expect((await goal(C, ws, fund))!.saved_paise).toBe("30000");
    expect(await goal(D, ws, fund)).toBeUndefined();
    await expectDbError(
      deposit(D, ws, fund, 1, { p_from_account_id: pool }),
      /not authorized/,
    );
  });

  it("budgets and goals notify the space without content", async () => {
    const ws = await group();
    const savings = await account(A, ws, "bank", 0);
    const pool = await account(A, ws, "bank", 0);
    await createBudget(A, ws, { categories: [limit(groceries, 100_00)] });
    const fund = await createGoal(A, ws, savings);
    await call({ user: A }, "record_contribution", {
      p_workspace_id: ws,
      p_pooled_account_id: pool,
      p_amount_paise: 100_00,
      p_effective_date: today,
      p_description: null,
      p_idempotency_key: key(),
    });
    await deposit(A, ws, fund, 50_00, { p_from_account_id: pool });
    const rows = await db.rows<{ payload: Record<string, unknown> }>(
      "postgres",
      "select payload from realtime.messages where topic = $1",
      [`workspace:${ws}`],
    );
    const entities = rows.map((r) => r.payload.entity);
    for (const table of [
      "budgets",
      "budget_categories",
      "savings_goals",
      "savings_contributions",
    ]) {
      expect(entities).toContain(table);
    }
    for (const { payload } of rows) {
      expect(Object.keys(payload).sort()).toEqual(
        Object.keys(payload).includes("id") ? ["entity", "id", "op"] : ["entity", "op"],
      );
    }
  });
});
