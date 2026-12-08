import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { expectDbError, isRemote, TestDb } from "./harness";

/** Phase 4 (ADR 0005 §7): private Broadcast authorization and payloads. */
let db: TestDb;
let A: string, B: string, D: string;
let duo: string;

const today = new Date().toISOString().slice(0, 10);
const topic = (ws: string) => `workspace:${ws}`;

/** Messages the user may receive on a topic, as Realtime authorizes them. */
async function receive(user: string, t: string) {
  return db.as({ user }, async (tx) => {
    await tx.query("select set_config('realtime.topic', $1, true)", [t]);
    const { rows } = await tx.query<{ payload: Record<string, unknown>; event: string }>(
      "select payload, event from realtime.messages where topic = $1",
      [t],
    );
    return rows;
  });
}

async function createAccount(user: string, ws: string) {
  const [row] = await db.rows<{ id: string }>(
    { user },
    `select public.create_account(p_workspace_id => $1, p_name => $2, p_type => 'bank',
       p_opening_balance_paise => 0, p_opening_date => $3, p_idempotency_key => $4) as id`,
    [ws, `Pool ${randomUUID().slice(0, 6)}`, today, randomUUID()],
  );
  return row!.id;
}

beforeAll(async () => {
  db = await TestDb.create();
  A = await db.createUser("rt-a@example.test");
  B = await db.createUser("rt-b@example.test");
  D = await db.createUser("rt-d@example.test");
  duo = await db.createSharedWorkspace("duo", A, [{ userId: B, role: "member" }]);
  await createAccount(A, duo);
});

afterAll(async () => {
  await db.close();
});

describe("realtime broadcasts", () => {
  it("active members receive change notices that carry no financial data", async () => {
    for (const user of [A, B]) {
      const messages = await receive(user, topic(duo));
      expect(messages.length).toBeGreaterThan(0);
      for (const m of messages) {
        expect(m.event).toBe("change");
        // Hosted realtime.send adds the broadcast's own message id.
        const { id, ...rest } = m.payload;
        expect(Object.keys(rest).sort()).toEqual(["entity", "op"]);
        if (id !== undefined) {
          const [stored] = await db.rows<{ n: number }>(
            "postgres",
            "select count(*)::int as n from realtime.messages where id::text = $1",
            [String(id)],
          );
          expect(stored!.n).toBe(1);
        }
      }
      expect(messages.map((m) => m.payload.entity)).toContain("accounts");
    }
  });

  it("non-members and other topics receive nothing", async () => {
    expect(await receive(D, topic(duo))).toEqual([]);
    const other = await db.createSharedWorkspace("group", D);
    await createAccount(D, other);
    expect(await receive(A, topic(other))).toEqual([]);
    expect(await receive(A, "workspace:not-a-uuid")).toEqual([]);
  });

  it("a removed member stops receiving immediately", async () => {
    const group = await db.createSharedWorkspace("group", A, [
      { userId: D, role: "member" },
    ]);
    await createAccount(A, group);
    expect((await receive(D, topic(group))).length).toBeGreaterThan(0);
    await db.removeMember(group, D);
    expect(await receive(D, topic(group))).toEqual([]);
  });

  it("Personal workspaces never broadcast", async () => {
    const personal = await db.personalWorkspaceId(A);
    await createAccount(A, personal);
    const [row] = await db.rows<{ n: number }>(
      "postgres",
      "select count(*)::int as n from realtime.messages where topic = $1",
      [topic(personal)],
    );
    expect(row!.n).toBe(0);
    expect(await receive(A, topic(personal))).toEqual([]);
  });

  it("clients cannot send or alter broadcasts", async () => {
    await expectDbError(
      db.rows(
        { user: A },
        `insert into realtime.messages (topic, extension, payload, event, private)
         values ($1, 'broadcast', '{}', 'change', true)`,
        [topic(duo)],
      ),
      /row-level security/,
    );
    const updated = await db.rows(
      { user: A },
      "update realtime.messages set payload = '{}' where topic = $1 returning 1",
      [topic(duo)],
    );
    expect(updated).toEqual([]);
  });

  // Needs to replace a Supabase-owned function, so PGlite only.
  it.skipIf(isRemote)(
    "a realtime failure never rolls back the financial write",
    async () => {
      const accountId = await db.as("postgres", async (tx) => {
        await tx.exec(`
        alter function realtime.send(jsonb, text, text, boolean) rename to send_ok;
        create function realtime.send(payload jsonb, event text, topic text, private boolean default true)
        returns void language plpgsql as $$ begin raise exception 'realtime down'; end $$;
      `);
        await tx.exec("set local role authenticated");
        await tx.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify({ sub: A, role: "authenticated" }),
        ]);
        const { rows } = await tx.query<{ id: string }>(
          `select public.create_account(p_workspace_id => $1, p_name => 'While down', p_type => 'cash',
           p_opening_balance_paise => 0, p_opening_date => $2, p_idempotency_key => $3) as id`,
          [duo, today, randomUUID()],
        );
        await tx.exec("reset role");
        await tx.exec(`
        drop function realtime.send(jsonb, text, text, boolean);
        alter function realtime.send_ok(jsonb, text, text, boolean) rename to send;
      `);
        return rows[0]!.id;
      });
      const rows = await db.rows(
        { user: A },
        "select id from public.accounts where id = $1",
        [accountId],
      );
      expect(rows).toHaveLength(1);
    },
  );
});
