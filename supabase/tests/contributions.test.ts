import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { expectDbError, type Role, TestDb } from "./harness";

/** Phase 4 (ADR 0005 §6): pooled accounts and contributions. */
let db: TestDb;
let A: string, B: string, C: string, D: string;
let wsA: string, wsB: string;
let bankA: string, bankB: string;

const key = () => randomUUID();
const today = new Date().toISOString().slice(0, 10);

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

const contribute = (
  user: string,
  ws: string,
  pool: string,
  amount: number,
  extra: Record<string, unknown> = {},
) =>
  call({ user }, "record_contribution", {
    p_workspace_id: ws,
    p_pooled_account_id: pool,
    p_amount_paise: amount,
    p_effective_date: today,
    p_description: null,
    p_idempotency_key: key(),
    ...extra,
  });

const reverse = (user: string, ws: string, journal: string, k = key()) =>
  call({ user }, "reverse_contribution", {
    p_workspace_id: ws,
    p_journal_id: journal,
    p_reason: "Entered by mistake",
    p_idempotency_key: k,
  });

async function flows(user: string, ws: string) {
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

async function byMember(user: string, ws: string) {
  const rows = await db.rows<{ member_id: string; contributed_paise: string }>(
    { user },
    "select * from public.contributions_by_member($1)",
    [ws],
  );
  return Object.fromEntries(rows.map((r) => [r.member_id, BigInt(r.contributed_paise)]));
}

/** Group: A owner, B admin, C member, with a pooled bank account. */
async function space() {
  const ws = await db.createSharedWorkspace("group", A, [
    { userId: B, role: "admin" },
    { userId: C, role: "member" },
  ]);
  const pool = await account(A, ws, "bank");
  return { ws, pool };
}

beforeAll(async () => {
  db = await TestDb.create();
  A = await db.createUser("ct-a@example.test");
  B = await db.createUser("ct-b@example.test");
  C = await db.createUser("ct-c@example.test");
  D = await db.createUser("ct-d@example.test");
  wsA = await db.personalWorkspaceId(A);
  wsB = await db.personalWorkspaceId(B);
  bankA = await account(A, wsA, "bank", 100_000_00);
  bankB = await account(B, wsB, "bank", 50_000_00);
});

afterAll(async () => {
  await db.close();
});

describe("recording contributions", () => {
  it("a contribution from a personal account moves money into the pool, balanced on both sides", async () => {
    const { ws, pool } = await space();
    const before = await balance(bankA);
    const shared = await contribute(A, ws, pool, 2_500_00, {
      p_source_account_id: bankA,
    });

    expect(await balance(pool)).toBe(2_500_00n);
    expect(await balance(bankA)).toBe(before - 2_500_00n);

    const lines = await db.rows<{
      workspace_id: string;
      account_id: string | null;
      nominal: string | null;
      side: string;
      member_id: string | null;
    }>(
      "postgres",
      `select l.workspace_id, l.account_id, l.nominal, l.side, l.member_id
       from public.ledger_entries l join public.journal_entries j on j.id = l.journal_id
       where j.id = $1 or j.linked_journal_id = $1 order by l.workspace_id = $2 desc, l.line_no`,
      [shared, ws],
    );
    expect(lines).toEqual([
      {
        workspace_id: ws,
        account_id: pool,
        nominal: null,
        side: "debit",
        member_id: null,
      },
      {
        workspace_id: ws,
        account_id: null,
        nominal: "member_contribution",
        side: "credit",
        member_id: A,
      },
      {
        workspace_id: wsA,
        account_id: null,
        nominal: "contribution_to_shared",
        side: "debit",
        member_id: null,
      },
      {
        workspace_id: wsA,
        account_id: bankA,
        nominal: null,
        side: "credit",
        member_id: null,
      },
    ]);
  });

  it("is neither income for the space nor expense for the contributor", async () => {
    const { ws, pool } = await space();
    const personalBefore = await flows(A, wsA);
    await contribute(A, ws, pool, 1_000_00, { p_source_account_id: bankA });
    await contribute(C, ws, pool, 500_00);
    expect(await flows(A, ws)).toEqual({ income: 0n, expense: 0n });
    expect(await flows(A, wsA)).toEqual(personalBefore);
  });

  it("spending from the pool is one shared expense, never a personal one", async () => {
    const { ws, pool } = await space();
    await contribute(A, ws, pool, 3_000_00, { p_source_account_id: bankA });
    const personalBefore = await flows(A, wsA);
    await call({ user: C }, "record_expense", {
      p_workspace_id: ws,
      p_funding_account_id: pool,
      p_amount_paise: 1_200_00,
      p_effective_date: today,
      p_description: "Groceries",
      p_idempotency_key: key(),
    });
    expect(await flows(C, ws)).toEqual({ income: 0n, expense: 1_200_00n });
    expect(await flows(A, wsA)).toEqual(personalBefore);
    expect(await balance(pool)).toBe(1_800_00n);
  });

  it("reports contributions per member", async () => {
    const { ws, pool } = await space();
    await contribute(A, ws, pool, 1_000_00, { p_source_account_id: bankA });
    await contribute(B, ws, pool, 700_00, { p_source_account_id: bankB });
    await contribute(C, ws, pool, 300_00);
    expect(await byMember(C, ws)).toEqual({ [A]: 1_000_00n, [B]: 700_00n, [C]: 300_00n });
    expect(await byMember(D, ws)).toEqual({});
  });

  it("is idempotent: a retry posts nothing new", async () => {
    const { ws, pool } = await space();
    const k = key();
    const first = await contribute(A, ws, pool, 100_00, {
      p_source_account_id: bankA,
      p_idempotency_key: k,
    });
    const before = await balance(bankA);
    const again = await contribute(A, ws, pool, 100_00, {
      p_source_account_id: bankA,
      p_idempotency_key: k,
    });
    expect(again).toBe(first);
    expect(await balance(bankA)).toBe(before);
    expect(await balance(pool)).toBe(100_00n);
  });
});

describe("contribution authorization", () => {
  it("nobody can debit another person's personal account", async () => {
    const { ws, pool } = await space();
    await expectDbError(
      contribute(C, ws, pool, 100_00, { p_source_account_id: bankA }),
      /source account not found/,
    );
    await expectDbError(
      contribute(A, ws, pool, 100_00, {
        p_source_account_id: bankA,
        p_contributor_id: B,
      }),
      /only contribute from your own accounts/,
    );
  });

  it("owners and admins record cash contributions for active members; members cannot", async () => {
    const { ws, pool } = await space();
    await contribute(B, ws, pool, 200_00, { p_contributor_id: C });
    expect(await byMember(A, ws)).toEqual({ [C]: 200_00n });
    await expectDbError(
      contribute(C, ws, pool, 100_00, { p_contributor_id: A }),
      /only owners and admins/,
    );
    await expectDbError(
      contribute(A, ws, pool, 100_00, { p_contributor_id: D }),
      /active member/,
    );
  });

  it("refuses non-members, Personal workspaces, liabilities and foreign pools", async () => {
    const { ws, pool } = await space();
    await expectDbError(contribute(D, ws, pool, 100_00), /not authorized/);
    await expectDbError(contribute(A, wsA, bankA, 100_00), /Duo or Group/);
    const card = await account(A, ws, "credit_card");
    await expectDbError(contribute(A, ws, card, 100_00), /pooled account must be one of/);
    const other = await space();
    await expectDbError(
      contribute(A, ws, other.pool, 100_00),
      /pooled account not found/,
    );
  });

  it("shared members never see the personal side", async () => {
    const { ws, pool } = await space();
    const shared = await contribute(A, ws, pool, 100_00, { p_source_account_id: bankA });
    for (const user of [B, C]) {
      const rows = await db.rows(
        { user },
        "select id from public.journal_entries where linked_journal_id = $1",
        [shared],
      );
      expect(rows).toEqual([]);
      const lines = await db.rows(
        { user },
        "select id from public.ledger_entries where account_id = $1",
        [bankA],
      );
      expect(lines).toEqual([]);
    }
  });

  it("a removed member's contributions keep their attribution", async () => {
    const { ws, pool } = await space();
    await contribute(C, ws, pool, 400_00);
    await db.removeMember(ws, C);
    expect(await byMember(A, ws)).toEqual({ [C]: 400_00n });
  });
});

describe("reversing contributions", () => {
  it("the contributor reverses a linked contribution as a pair", async () => {
    const { ws, pool } = await space();
    const before = await balance(bankA);
    const shared = await contribute(A, ws, pool, 900_00, { p_source_account_id: bankA });
    await reverse(A, ws, shared);
    expect(await balance(pool)).toBe(0n);
    expect(await balance(bankA)).toBe(before);
    expect(await byMember(A, ws)).toEqual({});
    const statuses = await db.rows<{ status: string }>(
      "postgres",
      "select status from public.journal_entries where id = $1 or linked_journal_id = $1",
      [shared],
    );
    expect(statuses.map((s) => s.status)).toEqual(["reversed", "reversed"]);
  });

  it("owners and admins cannot reverse a linked contribution (ADR 0005 Q2)", async () => {
    const { ws, pool } = await space();
    const shared = await contribute(C, ws, pool, 100_00, {
      p_source_account_id: await account(
        C,
        await db.personalWorkspaceId(C),
        "cash",
        1_000_00,
      ),
    });
    for (const user of [A, B]) {
      await expectDbError(reverse(user, ws, shared), /only the contributor/);
    }
  });

  it("unlinked contributions: the contributor, owners and admins may reverse; other members may not", async () => {
    const { ws, pool } = await space();
    const byC = await contribute(C, ws, pool, 100_00);
    const byB = await contribute(B, ws, pool, 100_00);
    await expectDbError(reverse(C, ws, byB), /only reverse their own/);
    await reverse(B, ws, byC);
    await reverse(B, ws, byB);
    expect(await balance(pool)).toBe(0n);
  });

  it("reverse_journal refuses contributions on either side", async () => {
    const { ws, pool } = await space();
    const shared = await contribute(A, ws, pool, 100_00, { p_source_account_id: bankA });
    const [personal] = await db.rows<{ id: string }>(
      "postgres",
      "select id from public.journal_entries where linked_journal_id = $1",
      [shared],
    );
    for (const [w, j] of [
      [ws, shared],
      [wsA, personal!.id],
    ]) {
      await expectDbError(
        call({ user: A }, "reverse_journal", {
          p_workspace_id: w,
          p_journal_id: j,
          p_reason: "x",
          p_idempotency_key: key(),
        }),
        /use reverse_contribution/,
      );
    }
  });

  it("reversal is idempotent and target-checked", async () => {
    const { ws, pool } = await space();
    const one = await contribute(A, ws, pool, 100_00);
    const two = await contribute(A, ws, pool, 200_00);
    const k = key();
    const rev = await reverse(A, ws, one, k);
    expect(await reverse(A, ws, one, k)).toBe(rev);
    await expectDbError(reverse(A, ws, two, k), /already used for a different operation/);
    await expectDbError(reverse(A, ws, one), /already reversed/);
  });
});

describe("ledger guards", () => {
  it("member attribution must name a member of the workspace", async () => {
    const { ws, pool } = await space();
    await expectDbError(
      db.rows(
        "postgres",
        `with j as (
           insert into public.journal_entries (workspace_id, effective_date, event_type, idempotency_key, created_by)
           values ($1, current_date, 'contribution', $4, $3) returning id)
         insert into public.ledger_entries (workspace_id, journal_id, line_no, account_id, nominal, side, amount_paise, member_id)
         select $1::uuid, j.id, 1, $2::uuid, null::public.ledger_nominal, 'debit'::public.ledger_side, 100, null::uuid from j
         union all
         select $1::uuid, j.id, 2, null::uuid, 'member_contribution', 'credit', 100, $5::uuid from j`,
        [ws, pool, A, key(), D],
      ),
      /not a member of this workspace/,
    );
  });

  it("the contribution link is immutable", async () => {
    const { ws, pool } = await space();
    const shared = await contribute(A, ws, pool, 100_00, { p_source_account_id: bankA });
    await expectDbError(
      db.rows(
        "postgres",
        "update public.journal_entries set linked_journal_id = null where linked_journal_id = $1",
        [shared],
      ),
      /immutable/,
    );
  });
});
