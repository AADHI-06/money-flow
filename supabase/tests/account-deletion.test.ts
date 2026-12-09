import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { expectDbError, type Role, TestDb } from "./harness";

/**
 * Phase 10 (ADR 0010 §7): deleting an account removes the user's Personal
 * workspace and nothing else; every shared ledger stays balanced and
 * unchanged.
 */
let db: TestDb;
let A: string, B: string, C: string;
let wsA: string, wsB: string;
let groceries: string;
const today = "2026-12-01";
const key = () => randomUUID();

async function call<T = string>(role: Role, fn: string, args: Record<string, unknown>) {
  const names = Object.keys(args);
  const [row] = await db.rows<{ result: T }>(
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

const expense = (user: string, ws: string, from: string, amount: number) =>
  call({ user }, "record_expense", {
    p_workspace_id: ws,
    p_funding_account_id: from,
    p_amount_paise: amount,
    p_effective_date: today,
    p_description: "Groceries",
    p_idempotency_key: key(),
    p_category_id: groceries,
  });

/** Every row, in every public table with a workspace_id, for a workspace. */
async function rowsIn(ws: string) {
  const tables = await db.rows<{ table_name: string }>(
    "postgres",
    `select table_name from information_schema.columns
      where table_schema = 'public' and column_name = 'workspace_id'
        and table_name in (select table_name from information_schema.tables
                            where table_schema = 'public' and table_type = 'BASE TABLE')
      order by 1`,
  );
  const counts: Record<string, number> = {};
  for (const { table_name } of tables) {
    const [row] = await db.rows<{ n: number }>(
      "postgres",
      `select count(*)::int as n from public.${table_name} where workspace_id = $1`,
      [ws],
    );
    if (row!.n > 0) counts[table_name] = row!.n;
  }
  const [w] = await db.rows<{ n: number }>(
    "postgres",
    "select count(*)::int as n from public.workspaces where id = $1",
    [ws],
  );
  if (w!.n > 0) counts.workspaces = w!.n;
  return counts;
}

/** A shared space's ledger, settlements and splits, in a comparable form. */
async function snapshot(ws: string) {
  const ledger = await db.rows(
    "postgres",
    `select j.id, j.status, j.event_type, l.account_id, l.side, l.amount_paise::text, l.member_id
       from public.journal_entries j join public.ledger_entries l on l.journal_id = j.id
      where j.workspace_id = $1 order by j.id, l.id`,
    [ws],
  );
  const unbalanced = await db.rows(
    "postgres",
    `select journal_id from public.ledger_entries where workspace_id = $1 group by journal_id
     having sum(case when side = 'debit' then amount_paise else -amount_paise end) <> 0`,
    [ws],
  );
  const settlements = await db.rows(
    "postgres",
    "select id, status, amount_paise::text from public.settlements where workspace_id = $1 order by id",
    [ws],
  );
  const splits = await db.rows(
    "postgres",
    `select s.id, p.member_id, p.share_paise::text from public.expense_splits s
       join public.split_participants p on p.split_id = s.id
      where s.workspace_id = $1 order by s.id, p.member_id`,
    [ws],
  );
  const balances = await db.rows(
    "postgres",
    `select b.account_id, b.balance_paise::text from public.account_balances b
       join public.accounts a on a.id = b.account_id where a.workspace_id = $1 order by 1`,
    [ws],
  );
  return { ledger, unbalanced, settlements, splits, balances };
}

beforeAll(async () => {
  db = await TestDb.create();
  A = await db.createUser("del-a@example.test");
  B = await db.createUser("del-b@example.test");
  C = await db.createUser("del-c@example.test");
  wsA = await db.personalWorkspaceId(A);
  wsB = await db.personalWorkspaceId(B);
  const [g] = await db.rows<{ id: string }>(
    "postgres",
    "select id from public.categories where slug = 'groceries'",
  );
  groceries = g!.id;
});

afterAll(async () => {
  await db.close();
});

describe("account deletion", () => {
  it("removes the Personal workspace and leaves shared ledgers unchanged", async () => {
    // A's Personal data: accounts, a card, a custom category, journals,
    // a reversal, a budget, a goal, a holding with a valuation.
    const bank = await account(A, wsA, "bank", 50_000_00);
    await call({ user: A }, "create_payment_instrument", {
      p_workspace_id: wsA,
      p_type: "debit_card",
      p_label: "Card",
      p_linked_account_id: bank,
      p_last4: "1234",
    });
    await call({ user: A }, "create_category", {
      p_workspace_id: wsA,
      p_name: "Pets",
      p_kind: "expense",
    });
    const spent = await expense(A, wsA, bank, 500_00);
    await call({ user: A }, "reverse_journal", {
      p_workspace_id: wsA,
      p_journal_id: spent,
      p_reason: "Entered twice",
      p_idempotency_key: key(),
    });
    await expense(A, wsA, bank, 300_00);
    await call({ user: A }, "create_budget", {
      p_workspace_id: wsA,
      p_name: "Food",
      p_period: "monthly",
      p_starts_on: today,
      p_ends_on: null,
      p_overall_limit_paise: 10_000_00,
      p_warn_at_percent: 80,
      p_categories: JSON.stringify([{ category_id: groceries, limit_paise: "500000" }]),
      p_idempotency_key: key(),
    });
    const savings = await account(A, wsA, "bank");
    const goal = await call({ user: A }, "create_goal", {
      p_workspace_id: wsA,
      p_name: "Trip",
      p_target_paise: 20_000_00,
      p_target_date: null,
      p_account_id: savings,
      p_idempotency_key: key(),
    });
    await call({ user: A }, "deposit_to_goal", {
      p_workspace_id: wsA,
      p_goal_id: goal,
      p_amount_paise: 1_000_00,
      p_effective_date: today,
      p_note: null,
      p_idempotency_key: key(),
      p_from_account_id: bank,
    });
    const inv = await account(A, wsA, "investment");
    const holding = await call({ user: A }, "create_holding", {
      p_workspace_id: wsA,
      p_account_id: inv,
      p_name: "Index fund",
      p_asset_class: "mutual_fund",
      p_idempotency_key: key(),
    });
    await call({ user: A }, "buy_holding", {
      p_workspace_id: wsA,
      p_holding_id: holding,
      p_from_account_id: bank,
      p_units_micro: 10_000_000,
      p_amount_paise: 2_000_00,
      p_fees_paise: 0,
      p_effective_date: today,
      p_note: null,
      p_idempotency_key: key(),
    });
    await call({ user: A }, "add_valuation", {
      p_workspace_id: wsA,
      p_holding_id: holding,
      p_valued_on: today,
      p_value_paise: 2_100_00,
      p_idempotency_key: key(),
    });

    // A shared space owned by B, where A contributed, paid a split and settled,
    // each linked to A's Personal bank account.
    const shared = await db.createSharedWorkspace("group", B, [
      { userId: A, role: "member" },
      { userId: C, role: "member" },
    ]);
    const pool = await account(B, shared, "bank");
    await call({ user: A }, "record_contribution", {
      p_workspace_id: shared,
      p_pooled_account_id: pool,
      p_amount_paise: 1_500_00,
      p_effective_date: today,
      p_description: null,
      p_idempotency_key: key(),
      p_source_account_id: bank,
    });
    await call({ user: A }, "record_split_expense", {
      p_workspace_id: shared,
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
      p_source_account_id: bank,
    });
    await call({ user: A }, "record_settlement", {
      p_workspace_id: shared,
      p_from_id: B,
      p_to_id: A,
      p_amount_paise: 300_00,
      p_effective_date: today,
      p_note: null,
      p_idempotency_key: key(),
      p_personal_account_id: bank,
    });

    const before = await snapshot(shared);
    expect(before.ledger.length).toBeGreaterThan(0);
    expect(before.splits.length).toBe(3);
    expect(before.settlements.length).toBe(1);
    const otherBefore = await rowsIn(wsB);
    expect(Object.keys(await rowsIn(wsA)).length).toBeGreaterThan(10);

    const result = await call<{ spaces_left: number; spaces_closed: number }>(
      { user: A },
      "delete_my_account",
      { p_confirm_email: " DEL-A@example.test " },
    );
    expect(result).toEqual({ spaces_left: 1, spaces_closed: 0 });

    // Nothing of the Personal workspace is left, in any table.
    expect(await rowsIn(wsA)).toEqual({});
    // The shared space is exactly as before and still balanced.
    const after = await snapshot(shared);
    expect(after).toEqual(before);
    expect(after.unbalanced).toEqual([]);
    // Other users' data is untouched.
    expect(await rowsIn(wsB)).toEqual(otherBefore);

    // A has left; attribution remains.
    const [m] = await db.rows<{ status: string }>(
      "postgres",
      "select status from public.workspace_members where workspace_id = $1 and user_id = $2",
      [shared, A],
    );
    expect(m!.status).toBe("removed");
    const audit = await db.rows<{
      workspace_id: string | null;
      metadata: Record<string, unknown>;
    }>(
      "postgres",
      "select workspace_id, metadata from public.audit_logs where actor_id = $1 and action = 'account.deleted'",
      [A],
    );
    expect(audit).toEqual([
      {
        workspace_id: null,
        metadata: {
          spaces_left: 1,
          spaces_closed: 0,
          personal_journals_deleted: expect.any(Number),
        },
      },
    ]);

    // A retry (e.g. after a failed sign-in deletion) succeeds and changes nothing.
    expect(
      await call({ user: A }, "delete_my_account", {
        p_confirm_email: "del-a@example.test",
      }),
    ).toEqual({ spaces_left: 0, spaces_closed: 0 });

    // The auth user can now be deleted; the profile goes with it.
    await db.rows("postgres", "delete from auth.users where id = $1", [A]);
    const [p] = await db.rows<{ n: number }>(
      "postgres",
      "select count(*)::int as n from public.profiles where id = $1",
      [A],
    );
    expect(p!.n).toBe(0);
    expect(await snapshot(shared)).toEqual(before);
  });

  it("requires the account's own email and a signed-in user", async () => {
    const U = await db.createUser("del-u@example.test");
    await expectDbError(
      call({ user: U }, "delete_my_account", { p_confirm_email: "someone@example.test" }),
      /email does not match/,
    );
    await expectDbError(
      call({ user: U }, "delete_my_account", { p_confirm_email: null }),
      /email does not match/,
    );
    await expectDbError(
      call("anon", "delete_my_account", { p_confirm_email: "del-u@example.test" }),
      /permission denied/,
    );
    expect(await rowsIn(await db.personalWorkspaceId(U))).toMatchObject({
      workspaces: 1,
    });
  });

  it("is refused while the user owns a shared space with other members", async () => {
    const O = await db.createUser("del-o@example.test");
    const M = await db.createUser("del-m@example.test");
    const space = await db.createSharedWorkspace("duo", O, [
      { userId: M, role: "member" },
    ]);
    await expectDbError(
      call({ user: O }, "delete_my_account", { p_confirm_email: "del-o@example.test" }),
      /transfer ownership of, or close, the shared spaces you own/,
    );
    const wsO = await db.personalWorkspaceId(O);
    expect((await rowsIn(wsO)).workspaces).toBe(1);

    // Once the other member has gone, the space is closed and kept.
    await db.removeMember(space, M);
    expect(
      await call({ user: O }, "delete_my_account", {
        p_confirm_email: "del-o@example.test",
      }),
    ).toEqual({ spaces_left: 0, spaces_closed: 1 });
    const [w] = await db.rows<{ status: string; owner_id: string }>(
      "postgres",
      "select status, owner_id from public.workspaces where id = $1",
      [space],
    );
    expect(w).toEqual({ status: "closed", owner_id: O });
    await db.rows("postgres", "delete from auth.users where id = $1", [O]);
    expect(await rowsIn(wsO)).toEqual({});
  });

  it("keeps posted history immutable everywhere else", async () => {
    const bank = await account(B, wsB, "bank", 1_000_00);
    const j = await expense(B, wsB, bank, 100_00);
    await expectDbError(
      db.rows("postgres", "delete from public.journal_entries where id = $1", [j]),
      /posted journals cannot be deleted/,
    );
    await expectDbError(
      db.rows("postgres", "delete from public.ledger_entries where journal_id = $1", [j]),
      /immutable/,
    );
    await expectDbError(
      db.rows("postgres", "delete from public.audit_logs where workspace_id = $1", [wsB]),
      /append-only/,
    );

    const shared = await db.createSharedWorkspace("group", B);
    await expectDbError(
      db.rows("postgres", "select private.purge_personal_workspace($1)", [shared]),
      /only a Personal workspace can be purged/,
    );
    await expectDbError(
      db.rows({ user: B }, "select private.purge_personal_workspace($1)", [wsB]),
      /permission denied/,
    );
    await expectDbError(
      db.rows(
        { user: B },
        "insert into private.workspace_purges (workspace_id) values ($1)",
        [wsB],
      ),
      /permission denied/,
    );
    // A purge marker left by an earlier transaction grants nothing.
    await db.rows(
      "postgres",
      "insert into private.workspace_purges (workspace_id, txid) values ($1, 1)",
      [wsB],
    );
    await expectDbError(
      db.rows("postgres", "delete from public.journal_entries where id = $1", [j]),
      /posted journals cannot be deleted/,
    );
  });
});
