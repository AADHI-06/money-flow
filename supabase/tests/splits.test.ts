import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import fixture from "../../tests/fixtures/split-allocation.json";
import { expectDbError, isRemote, type Role, TestDb } from "./harness";

/** Phase 5 (ADR 0006): split expenses, member balances and settlements. */
let db: TestDb;
let A: string, B: string, C: string, D: string;
let wsA: string, wsB: string, wsC: string;
let bankA: string, bankB: string, cardA: string;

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

type Participant = { member_id: string; value?: string };
const everyone = (...ids: string[]): Participant[] =>
  ids.map((member_id) => ({ member_id }));

const split = (
  user: string,
  ws: string,
  amount: number,
  participants: Participant[],
  extra: Record<string, unknown> = {},
) =>
  call({ user }, "record_split_expense", {
    p_workspace_id: ws,
    p_payer_id: user,
    p_amount_paise: amount,
    p_effective_date: today,
    p_description: "Dinner",
    p_category_id: null,
    p_method: "equal",
    p_participants: JSON.stringify(participants),
    p_idempotency_key: key(),
    ...extra,
  });

const reverseSplit = (user: string, ws: string, journal: string, k = key()) =>
  call({ user }, "reverse_split_expense", {
    p_workspace_id: ws,
    p_journal_id: journal,
    p_reason: "Entered by mistake",
    p_idempotency_key: k,
  });

const settle = (
  user: string,
  ws: string,
  from: string,
  to: string,
  amount: number,
  extra: Record<string, unknown> = {},
) =>
  call({ user }, "record_settlement", {
    p_workspace_id: ws,
    p_from_id: from,
    p_to_id: to,
    p_amount_paise: amount,
    p_effective_date: today,
    p_note: null,
    p_idempotency_key: key(),
    ...extra,
  });

const reverseSettlement = (user: string, ws: string, id: string) =>
  call({ user }, "reverse_settlement", {
    p_workspace_id: ws,
    p_settlement_id: id,
    p_reason: "Wrong amount",
  });

async function nets(user: string, ws: string) {
  const rows = await db.rows<{ member_id: string; net_paise: string }>(
    { user },
    "select * from public.member_balances($1)",
    [ws],
  );
  return Object.fromEntries(rows.map((r) => [r.member_id, BigInt(r.net_paise)]));
}

async function pairs(user: string, ws: string) {
  const rows = await db.rows<{
    debtor_id: string;
    creditor_id: string;
    amount_paise: string;
  }>({ user }, "select * from public.pairwise_balances($1)", [ws]);
  return rows.map((r) => [r.debtor_id, r.creditor_id, BigInt(r.amount_paise)] as const);
}

/** Net balances sum to zero and agree with the pairwise view. */
async function expectConsistent(user: string, ws: string) {
  const net = await nets(user, ws);
  const sum = Object.values(net).reduce((a, b) => a + b, 0n);
  expect(sum).toBe(0n);
  const fromPairs: Record<string, bigint> = {};
  for (const [debtor, creditor, amount] of await pairs(user, ws)) {
    fromPairs[debtor] = (fromPairs[debtor] ?? 0n) - amount;
    fromPairs[creditor] = (fromPairs[creditor] ?? 0n) + amount;
  }
  for (const id of new Set([...Object.keys(net), ...Object.keys(fromPairs)])) {
    expect(fromPairs[id] ?? 0n).toBe(net[id] ?? 0n);
  }
}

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

/** Group: A owner, B admin, C member. */
const group = () =>
  db.createSharedWorkspace("group", A, [
    { userId: B, role: "admin" },
    { userId: C, role: "member" },
  ]);

beforeAll(async () => {
  db = await TestDb.create();
  A = await db.createUser("sp-a@example.test");
  B = await db.createUser("sp-b@example.test");
  C = await db.createUser("sp-c@example.test");
  D = await db.createUser("sp-d@example.test");
  wsA = await db.personalWorkspaceId(A);
  wsB = await db.personalWorkspaceId(B);
  wsC = await db.personalWorkspaceId(C);
  bankA = await account(A, wsA, "bank", 100_000_00);
  bankB = await account(B, wsB, "bank", 50_000_00);
  cardA = await account(A, wsA, "credit_card", 0);
});

afterAll(async () => {
  await db.close();
});

describe("allocation matches the shared fixture (ADR 0006 §3)", () => {
  const ids = fixture.ids as Record<string, string>;
  for (const c of fixture.cases) {
    it(c.name, async () => {
      const participants = c.participants.map((p) => ({
        member_id: ids[p.id],
        ...("value" in p ? { value: p.value } : {}),
      }));
      const query = db.rows<{
        member_id: string;
        share_paise: string;
        got_remainder: boolean;
      }>(
        "postgres",
        "select member_id, share_paise::text, got_remainder from private.allocate_split($1, $2, $3) order by pos",
        [c.total, c.method, JSON.stringify(participants)],
      );
      if ("error" in c && c.error) {
        await expectDbError(query, /./);
        return;
      }
      const rows = await query;
      expect(
        rows.map((r) => ({
          id: r.member_id,
          share: r.share_paise,
          remainder: r.got_remainder,
        })),
      ).toEqual(c.expected!.map((e) => ({ ...e, id: ids[e.id] })));
    });
  }
});

describe("recording a split expense", () => {
  it("records the expense once in the space; the payer's personal side is not an expense", async () => {
    const ws = await group();
    const before = await balance(bankA);
    const sharedBefore = await flows(A, ws);
    const personalBefore = await flows(A, wsA);

    const journal = await split(A, ws, 900_00, everyone(A, B, C), {
      p_source_account_id: bankA,
    });

    expect(await balance(bankA)).toBe(before - 900_00n);
    expect((await flows(A, ws)).expense - sharedBefore.expense).toBe(900_00n);
    const personal = await flows(A, wsA);
    expect(personal.expense).toBe(personalBefore.expense);
    expect(personal.income).toBe(personalBefore.income);

    const lines = await db.rows<{
      workspace_id: string;
      nominal: string | null;
      account_id: string | null;
      side: string;
      member_id: string | null;
    }>(
      "postgres",
      `select l.workspace_id, l.nominal, l.account_id, l.side, l.member_id
       from public.ledger_entries l join public.journal_entries j on j.id = l.journal_id
       where j.id = $1 or j.linked_journal_id = $1 order by l.workspace_id = $2 desc, l.line_no`,
      [journal, ws],
    );
    expect(lines).toEqual([
      {
        workspace_id: ws,
        nominal: "expense",
        account_id: null,
        side: "debit",
        member_id: null,
      },
      {
        workspace_id: ws,
        nominal: "member_paid",
        account_id: null,
        side: "credit",
        member_id: A,
      },
      {
        workspace_id: wsA,
        nominal: "shared_balance",
        account_id: null,
        side: "debit",
        member_id: null,
      },
      {
        workspace_id: wsA,
        nominal: null,
        account_id: bankA,
        side: "credit",
        member_id: null,
      },
    ]);

    const shares = await db.rows<{ member_id: string; share_paise: string }>(
      { user: B },
      `select p.member_id, p.share_paise::text from public.split_participants p
       join public.expense_splits s on s.id = p.split_id where s.journal_id = $1`,
      [journal],
    );
    expect(shares).toHaveLength(3);
    expect(shares.every((s) => s.share_paise === "30000")).toBe(true);

    // Co-members cannot see the payer's Personal journal.
    const visible = await db.rows(
      { user: B },
      "select id from public.journal_entries where linked_journal_id = $1",
      [journal],
    );
    expect(visible).toHaveLength(0);
  });

  it("can be paid with a personal credit card", async () => {
    const ws = await group();
    await split(A, ws, 120_00, everyone(A, B), { p_source_account_id: cardA });
    expect(await balance(cardA)).toBe(120_00n);
  });

  it("supports exact, percentage and weighted splits computed by the database", async () => {
    const ws = await group();
    const journal = await split(
      A,
      ws,
      100,
      [
        { member_id: A, value: "3333" },
        { member_id: B, value: "3333" },
        { member_id: C, value: "3334" },
      ],
      { p_method: "percentage" },
    );
    const rows = await db.rows<{ member_id: string; share_paise: string }>(
      "postgres",
      `select p.member_id, p.share_paise::text from public.split_participants p
       join public.expense_splits s on s.id = p.split_id where s.journal_id = $1`,
      [journal],
    );
    const byMember = Object.fromEntries(rows.map((r) => [r.member_id, r.share_paise]));
    expect(byMember[C]).toBe("34");
    expect(byMember[A]).toBe("33");

    await split(
      A,
      ws,
      1000,
      [
        { member_id: A, value: "600" },
        { member_id: B, value: "400" },
      ],
      { p_method: "exact" },
    );
    await expectDbError(
      split(
        A,
        ws,
        1000,
        [
          { member_id: A, value: "600" },
          { member_id: B, value: "300" },
        ],
        { p_method: "exact" },
      ),
      /add up to the total/,
    );
    await split(
      A,
      ws,
      1000,
      [
        { member_id: B, value: "1" },
        { member_id: C, value: "2" },
      ],
      { p_method: "weights" },
    );
    await expectConsistent(A, ws);
  });

  it("enforces who can pay, who can be included, and where", async () => {
    const ws = await group();
    // Owner or admin on behalf of another member, without a personal source.
    await split(B, ws, 300_00, everyone(A, C), { p_payer_id: C });
    await expectDbError(
      split(C, ws, 300_00, everyone(A, C), { p_payer_id: A }),
      /only owners and admins/,
    );
    await expectDbError(
      split(A, ws, 300_00, everyone(A, C), { p_payer_id: B, p_source_account_id: bankA }),
      /only pay from your own accounts/,
    );
    // Someone else's personal account cannot be the source.
    await expectDbError(
      split(A, ws, 300_00, everyone(A, B), { p_source_account_id: bankB }),
      /source account not found/,
    );
    await expectDbError(split(A, ws, 300_00, everyone(A, D)), /active member/);
    await expectDbError(split(D, ws, 300_00, everyone(A)), /not authorized/);
    await expectDbError(split(A, wsA, 300_00, everyone(A)), /Duo or Group/);
    await expectDbError(split(A, ws, 300_00, everyone(A, A)), /only once/);
    await expectDbError(split(A, ws, 2, everyone(A, B, C)), /at least 1 paisa/);

    await db.removeMember(ws, C);
    await expectDbError(split(A, ws, 300_00, everyone(A, C)), /active member/);
    await expectDbError(split(B, ws, 300_00, everyone(A), { p_payer_id: C }), /payer/);
  });

  it("is idempotent", async () => {
    const ws = await group();
    const k = key();
    const first = await split(A, ws, 50_00, everyone(A, B), { p_idempotency_key: k });
    const again = await split(A, ws, 50_00, everyone(A, B), { p_idempotency_key: k });
    expect(again).toBe(first);
    const [row] = await db.rows<{ n: number }>(
      "postgres",
      "select count(*)::int as n from public.expense_splits where journal_id = $1",
      [first],
    );
    expect(row!.n).toBe(1);

    const pool = await account(A, ws, "bank");
    const plain = key();
    await call({ user: A }, "record_contribution", {
      p_workspace_id: ws,
      p_pooled_account_id: pool,
      p_amount_paise: 100,
      p_effective_date: today,
      p_description: null,
      p_idempotency_key: plain,
    });
    await expectDbError(
      split(A, ws, 50_00, everyone(A, B), { p_idempotency_key: plain }),
      /different operation/,
    );
  });
});

describe("member balances", () => {
  it("nets what each member paid against their shares and agrees pairwise", async () => {
    const ws = await group();
    await split(A, ws, 900_00, everyone(A, B, C));
    await split(B, ws, 300_00, everyone(A, B));

    expect(await nets(C, ws)).toEqual({ [A]: 450_00n, [B]: -150_00n, [C]: -300_00n });
    const owed = await pairs(C, ws);
    expect(owed).toContainEqual([C, A, 300_00n]);
    expect(owed).toContainEqual([B, A, 150_00n]);
    expect(owed).toHaveLength(2);
    await expectConsistent(A, ws);
  });

  it("is visible only to active members", async () => {
    const ws = await group();
    await split(A, ws, 600_00, everyone(A, B, C));
    expect(await nets(D, ws)).toEqual({});
    expect(await pairs(D, ws)).toEqual([]);
    await db.removeMember(ws, C);
    expect(await nets(C, ws)).toEqual({});
    // History keeps the removed member's balance.
    expect((await nets(A, ws))[C]).toBe(-200_00n);
  });

  it("clients cannot write split or settlement rows directly", async () => {
    const ws = await group();
    const journal = await split(A, ws, 600_00, everyone(A, B));
    await expectDbError(
      db.rows(
        { user: A },
        "update public.expense_splits set status = 'void', voided_at = now() where journal_id = $1",
        [journal],
      ),
      /permission denied/,
    );
    await expectDbError(
      db.rows(
        { user: A },
        `insert into public.settlements (workspace_id, from_id, to_id, amount_paise, effective_date, created_by, idempotency_key)
         values ($1, $2, $3, 1, current_date, $2, 'abcdefgh')`,
        [ws, B, A],
      ),
      /permission denied/,
    );
  });

  it("shares and splits are immutable even for trusted roles", async () => {
    const ws = await group();
    const journal = await split(A, ws, 600_00, everyone(A, B));
    await expectDbError(
      db.rows(
        "postgres",
        `update public.split_participants set share_paise = 1
         where split_id = (select id from public.expense_splits where journal_id = $1)`,
        [journal],
      ),
      /immutable/,
    );
    await expectDbError(
      db.rows("postgres", "delete from public.expense_splits where journal_id = $1", [
        journal,
      ]),
      /cannot be deleted/,
    );
    await expectDbError(
      db.rows(
        "postgres",
        "update public.expense_splits set total_paise = 1 where journal_id = $1",
        [journal],
      ),
      /immutable/,
    );
  });

  it.skipIf(isRemote)("a split whose shares do not add up cannot commit", async () => {
    const ws = await group();
    const pool = await account(A, ws, "bank", 1_000_00);
    const journal = await call({ user: A }, "record_expense", {
      p_workspace_id: ws,
      p_funding_account_id: pool,
      p_amount_paise: 100_00,
      p_effective_date: today,
      p_description: null,
      p_idempotency_key: key(),
    });
    // Even a trusted role cannot commit a split with no or wrong shares.
    await expectDbError(
      db.rows(
        "postgres",
        `insert into public.expense_splits (workspace_id, journal_id, payer_id, method, total_paise, created_by)
         values ($1, $2, $3, 'exact', 10000, $3)`,
        [ws, journal, A],
      ),
      /add up to the total/,
    );
    await expectDbError(
      db.as("postgres", async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          `insert into public.expense_splits (workspace_id, journal_id, payer_id, method, total_paise, created_by)
           values ($1, $2, $3, 'exact', 10000, $3) returning id`,
          [ws, journal, A],
        );
        await tx.query(
          `insert into public.split_participants (split_id, workspace_id, member_id, share_paise, position)
           values ($1, $2, $3, 9999, 1)`,
          [rows[0]!.id, ws, A],
        );
      }),
      /add up to the total/,
    );
  });
});

describe("settlements", () => {
  it("partial then full settlement brings the pair to zero; overpaying is refused", async () => {
    const ws = await group();
    await split(A, ws, 900_00, everyone(A, B, C));

    await settle(C, ws, C, A, 100_00);
    expect((await nets(A, ws))[C]).toBe(-200_00n);
    await expectDbError(settle(C, ws, C, A, 200_01), /more than what is owed/);
    await settle(C, ws, C, A, 200_00);
    expect((await nets(A, ws))[C]).toBe(0n);
    expect(await pairs(A, ws)).toEqual([[B, A, 300_00n]]);
    await expectDbError(settle(C, ws, C, A, 1), /more than what is owed/);
    // Settling in the wrong direction is refused too.
    await expectDbError(settle(A, ws, A, B, 1), /more than what is owed/);
    await expectConsistent(B, ws);
  });

  it("is never income or expense, on either side", async () => {
    const ws = await group();
    await split(B, ws, 1_000_00, everyone(A, B));
    const personalA = await flows(A, wsA);
    const personalB = await flows(B, wsB);
    const shared = await flows(A, ws);
    const bankBefore = await balance(bankA);
    const bankBBefore = await balance(bankB);

    const id = await settle(A, ws, A, B, 500_00, { p_personal_account_id: bankA });
    await call({ user: B }, "link_settlement_account", {
      p_workspace_id: ws,
      p_settlement_id: id,
      p_account_id: bankB,
      p_idempotency_key: key(),
    });

    expect(await balance(bankA)).toBe(bankBefore - 500_00n);
    expect(await balance(bankB)).toBe(bankBBefore + 500_00n);
    expect(await flows(A, wsA)).toEqual(personalA);
    expect(await flows(B, wsB)).toEqual(personalB);
    expect(await flows(A, ws)).toEqual(shared);
  });

  it("enforces who can record and link", async () => {
    const ws = await group();
    await split(A, ws, 900_00, everyone(A, B, C));
    // A member cannot record a settlement between others.
    await expectDbError(settle(C, ws, B, A, 100_00), /you paid or received/);
    // An admin can, but without a personal side.
    await settle(B, ws, C, A, 100_00);
    await expectDbError(
      settle(B, ws, C, A, 100_00, { p_personal_account_id: bankB }),
      /your own side/,
    );
    await expectDbError(settle(D, ws, C, A, 100_00), /not authorized/);
    await expectDbError(settle(A, ws, A, A, 100_00), /two different people/);
    await expectDbError(settle(A, wsA, A, B, 100_00), /Duo or Group|not authorized/);
    await expectDbError(settle(C, ws, C, D, 1), /member of this workspace|more than/);

    const id = await settle(C, ws, C, A, 100_00);
    // Only the two parties can link a side, each only once.
    await expectDbError(
      call({ user: B }, "link_settlement_account", {
        p_workspace_id: ws,
        p_settlement_id: id,
        p_account_id: bankB,
        p_idempotency_key: key(),
      }),
      /your own side/,
    );
    const link = () =>
      call({ user: A }, "link_settlement_account", {
        p_workspace_id: ws,
        p_settlement_id: id,
        p_account_id: bankA,
        p_idempotency_key: key(),
      });
    await link();
    await expectDbError(link(), /already linked/);
    // Someone else's account cannot be linked.
    await expectDbError(
      call({ user: C }, "link_settlement_account", {
        p_workspace_id: ws,
        p_settlement_id: id,
        p_account_id: bankA,
        p_idempotency_key: key(),
      }),
      /personal account not found/,
    );
  });

  it("is idempotent", async () => {
    const ws = await group();
    await split(A, ws, 900_00, everyone(A, B, C));
    const k = key();
    const first = await settle(C, ws, C, A, 100_00, { p_idempotency_key: k });
    expect(await settle(C, ws, C, A, 100_00, { p_idempotency_key: k })).toBe(first);
    await expectDbError(
      settle(C, ws, C, A, 50_00, { p_idempotency_key: k }),
      /different operation/,
    );
    expect((await nets(A, ws))[C]).toBe(-200_00n);
  });

  it("only the recorder reverses; balances and the recorder's own link are restored", async () => {
    const ws = await group();
    await split(B, ws, 800_00, everyone(A, B));
    const bankBefore = await balance(bankA);
    const bankBBefore = await balance(bankB);
    const id = await settle(A, ws, A, B, 400_00, { p_personal_account_id: bankA });
    await call({ user: B }, "link_settlement_account", {
      p_workspace_id: ws,
      p_settlement_id: id,
      p_account_id: bankB,
      p_idempotency_key: key(),
    });

    await expectDbError(reverseSettlement(B, ws, id), /only the person who recorded/);
    await reverseSettlement(A, ws, id);
    await reverseSettlement(A, ws, id); // retry is a no-op
    expect((await nets(A, ws))[A]).toBe(-400_00n);
    expect(await balance(bankA)).toBe(bankBefore);
    // B's own link stays until B reverses it in their Personal workspace.
    expect(await balance(bankB)).toBe(bankBBefore + 400_00n);
    const [link] = await db.rows<{ id: string }>(
      { user: B },
      "select id from public.journal_entries where linked_settlement_id = $1 and status = 'posted'",
      [id],
    );
    await call({ user: B }, "reverse_journal", {
      p_workspace_id: wsB,
      p_journal_id: link!.id,
      p_reason: "Settlement was reversed",
      p_idempotency_key: key(),
    });
    expect(await balance(bankB)).toBe(bankBBefore);

    await expectDbError(
      call({ user: A }, "link_settlement_account", {
        p_workspace_id: ws,
        p_settlement_id: id,
        p_account_id: bankA,
        p_idempotency_key: key(),
      }),
      /has been reversed/,
    );
    await expectConsistent(A, ws);
  });

  it("can settle with a member who has left, but not in a closed space", async () => {
    const ws = await group();
    await split(A, ws, 900_00, everyone(A, B, C));
    await db.removeMember(ws, C);
    await settle(A, ws, C, A, 300_00);
    expect((await nets(A, ws))[C]).toBe(0n);

    await call({ user: A }, "close_workspace", { p_workspace_id: ws });
    await expectDbError(settle(B, ws, B, A, 1), /closed|not authorized/);
  });
});

describe("corrections", () => {
  it("reversing a linked split expense reverses both sides, voids the split and restores balances", async () => {
    const ws = await group();
    const before = await balance(bankA);
    const journal = await split(A, ws, 600_00, everyone(A, B, C), {
      p_source_account_id: bankA,
    });
    // ADR 0005 Q2 applied to splits: only the payer, even over the owner role.
    await expectDbError(reverseSplit(B, ws, journal), /only the payer/);

    const k = key();
    const reversal = await reverseSplit(A, ws, journal, k);
    expect(await reverseSplit(A, ws, journal, k)).toBe(reversal);
    await expectDbError(reverseSplit(A, ws, journal), /already reversed/);

    expect(await balance(bankA)).toBe(before);
    expect(await nets(A, ws)).toEqual({});
    const [row] = await db.rows<{ status: string }>(
      "postgres",
      "select status from public.expense_splits where journal_id = $1",
      [journal],
    );
    expect(row!.status).toBe("void");
    const personal = await db.rows<{ status: string }>(
      "postgres",
      "select status from public.journal_entries where linked_journal_id = $1",
      [journal],
    );
    expect(personal).toEqual([{ status: "reversed" }]);
  });

  it("an unlinked split can be reversed by its recorder, an owner or an admin", async () => {
    const ws = await group();
    const byC = await split(C, ws, 300_00, everyone(B, C));
    const byB = await split(B, ws, 300_00, everyone(B, C));
    await expectDbError(
      reverseSplit(C, ws, byB),
      /only reverse split expenses they recorded/,
    );
    await reverseSplit(A, ws, byB);
    await reverseSplit(C, ws, byC);
    await expectConsistent(A, ws);
  });

  it("reverse_journal and record_refund refuse split expenses", async () => {
    const ws = await group();
    const journal = await split(A, ws, 600_00, everyone(A, B), {
      p_source_account_id: bankA,
    });
    await expectDbError(
      call({ user: A }, "reverse_journal", {
        p_workspace_id: ws,
        p_journal_id: journal,
        p_reason: "x",
        p_idempotency_key: key(),
      }),
      /reverse_split_expense/,
    );
    const [personal] = await db.rows<{ id: string }>(
      "postgres",
      "select id from public.journal_entries where linked_journal_id = $1",
      [journal],
    );
    await expectDbError(
      call({ user: A }, "reverse_journal", {
        p_workspace_id: wsA,
        p_journal_id: personal!.id,
        p_reason: "x",
        p_idempotency_key: key(),
      }),
      /reverse_split_expense/,
    );
    await expectDbError(
      call({ user: A }, "record_refund", {
        p_workspace_id: ws,
        p_original_journal_id: journal,
        p_amount_paise: 100,
        p_effective_date: today,
        p_description: null,
        p_idempotency_key: key(),
      }),
      /cannot be refunded/,
    );
  });

  it("balances stay consistent through a mixed sequence", async () => {
    const ws = await group();
    const people = [A, B, C];
    const journals: string[] = [];
    for (let i = 0; i < 9; i++) {
      const payer = people[i % 3]!;
      journals.push(
        await split(
          payer,
          ws,
          1_000 + i * 337,
          everyone(...people.filter((_, j) => j !== (i + 1) % 3 || i % 2 === 0)),
        ),
      );
      await expectConsistent(payer, ws);
    }
    await reverseSplit(A, ws, journals[0]!);
    for (const [debtor, creditor, amount] of await pairs(A, ws)) {
      await settle(debtor, ws, debtor, creditor, Number(amount / 2n) || 1);
      await expectConsistent(A, ws);
    }
    await reverseSplit(A, ws, journals[3]!);
    await expectConsistent(A, ws);
  }, 180_000);

  it("the shared ledger balances: member_paid credits equal active split totals", async () => {
    const ws = await group();
    await split(A, ws, 700_00, everyone(A, B));
    const j = await split(B, ws, 300_00, everyone(A, B, C));
    await reverseSplit(B, ws, j);
    const [row] = await db.rows<{ ledger: string; splits: string }>(
      "postgres",
      `select
         (select coalesce(sum(case side when 'credit' then amount_paise else -amount_paise end), 0)
          from public.ledger_entries where workspace_id = $1 and nominal = 'member_paid')::text as ledger,
         (select coalesce(sum(total_paise), 0) from public.expense_splits
          where workspace_id = $1 and status = 'active')::text as splits`,
      [ws],
    );
    expect(row!.ledger).toBe(row!.splits);
  });
});

describe("Personal privacy", () => {
  it("co-members never see the payer's Personal ledger or accounts", async () => {
    const ws = await group();
    await split(C, ws, 200_00, everyone(B, C));
    const seen = await db.rows(
      { user: B },
      "select id from public.journal_entries where workspace_id = $1",
      [wsC],
    );
    expect(seen).toHaveLength(0);
  });
});

describe("realtime", () => {
  it("splits and settlements notify the space without content", async () => {
    const ws = await group();
    await split(A, ws, 300_00, everyone(A, B));
    await settle(B, ws, B, A, 100_00);
    const rows = await db.rows<{ payload: Record<string, unknown> }>(
      "postgres",
      "select payload from realtime.messages where topic = $1",
      [`workspace:${ws}`],
    );
    const entities = rows.map((r) => r.payload.entity);
    expect(entities).toContain("expense_splits");
    expect(entities).toContain("settlements");
    for (const { payload } of rows) {
      expect(Object.keys(payload).sort()).toEqual(
        Object.keys(payload).includes("id") ? ["entity", "id", "op"] : ["entity", "op"],
      );
    }
  });
});
