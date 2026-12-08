import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { expectDbError, TestDb } from "./harness";

/** Database-enforced workspace invariants (docs/DATABASE_SCHEMA.md §9). */
let db: TestDb;
let A: string, B: string, C: string;

beforeAll(async () => {
  db = await TestDb.create();
  A = await db.createUser("inv-a@example.test");
  B = await db.createUser("inv-b@example.test");
  C = await db.createUser("inv-c@example.test");
});

afterAll(async () => {
  await db.close();
});

const addMember = (workspaceId: string, userId: string, role: string) =>
  db.rows(
    "postgres",
    "insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, $3)",
    [workspaceId, userId, role],
  );

describe("Duo limits", () => {
  it("a Duo cannot have more than two active members", async () => {
    await expectDbError(
      db.createSharedWorkspace("duo", A, [
        { userId: B, role: "member" },
        { userId: C, role: "member" },
      ]),
      /more than two active members/,
    );
  });

  it("the Duo limit holds even for a caller who cannot see the Duo's rows", async () => {
    // Regression: invariant triggers must not evaluate counts under the
    // caller's RLS view. Temporarily give `authenticated` a write path (rolled
    // back with the transaction) and try to overfill a Duo the caller cannot see.
    const duo = await db.createSharedWorkspace("duo", A, [{ userId: B, role: "member" }]);
    await expectDbError(
      db.as("postgres", async (tx) => {
        await tx.exec(
          "grant insert on public.workspace_members to authenticated; " +
            "create policy probe_insert on public.workspace_members for insert to authenticated with check (true);",
        );
        await tx.exec("set local role authenticated");
        await tx.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify({ sub: C, role: "authenticated" }),
        ]);
        await tx.query(
          "insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')",
          [duo, C],
        );
      }),
      /more than two active members/,
    );
  });

  it("a Duo slot frees up after a member is removed", async () => {
    const duo = await db.createSharedWorkspace("duo", A, [{ userId: B, role: "member" }]);
    await db.removeMember(duo, B);
    await addMember(duo, C, "member");
    const [n] = await db.rows<{ n: number }>(
      "postgres",
      "select count(*)::int as n from public.workspace_members where workspace_id = $1 and status = 'active'",
      [duo],
    );
    expect(n?.n).toBe(2);
  });
});

describe("Personal workspace rules", () => {
  it("each user has at most one Personal workspace", async () => {
    await expectDbError(
      db.as("postgres", async (tx) => {
        const r = await tx.query<{ id: string }>(
          "insert into public.workspaces (type, name, owner_id) values ('personal', 'Second', $1) returning id",
          [A],
        );
        await tx.query(
          "insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')",
          [r.rows[0]!.id, A],
        );
      }),
      /workspaces_one_personal_per_owner/,
    );
  });

  it("a Personal workspace cannot gain other members", async () => {
    await expectDbError(
      addMember(await db.personalWorkspaceId(A), B, "member"),
      /exactly one member/,
    );
  });

  it("the Personal owner role cannot be downgraded", async () => {
    const personalA = await db.personalWorkspaceId(A);
    await expectDbError(
      db.rows(
        "postgres",
        "update public.workspace_members set role = 'admin' where workspace_id = $1",
        [personalA],
      ),
      /exactly one member/,
    );
  });

  it("a Personal workspace cannot be transferred", async () => {
    const personalA = await db.personalWorkspaceId(A);
    await expectDbError(
      db.rows("postgres", "update public.workspaces set owner_id = $2 where id = $1", [
        personalA,
        B,
      ]),
      /cannot be transferred/,
    );
  });
});

describe("ownership", () => {
  it("a workspace without an owner membership cannot be committed", async () => {
    await expectDbError(
      db.rows(
        "postgres",
        "insert into public.workspaces (type, name, owner_id) values ('group', 'Ownerless', $1)",
        [A],
      ),
      /exactly one active owner membership/,
    );
  });

  it("the owner membership must belong to the workspace owner", async () => {
    await expectDbError(
      db.as("postgres", async (tx) => {
        const r = await tx.query<{ id: string }>(
          "insert into public.workspaces (type, name, owner_id) values ('group', 'Mismatch', $1) returning id",
          [A],
        );
        await tx.query(
          "insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')",
          [r.rows[0]!.id, B],
        );
      }),
      /owner membership must match workspace owner/,
    );
  });

  it("the owner cannot be removed without transferring ownership", async () => {
    const group = await db.createSharedWorkspace("group", A, [
      { userId: B, role: "admin" },
    ]);
    await expectDbError(db.removeMember(group, A), /exactly one active owner membership/);
  });

  it("ownership can be transferred atomically in one transaction", async () => {
    const group = await db.createSharedWorkspace("group", A, [
      { userId: B, role: "admin" },
    ]);
    await db.as("postgres", async (tx) => {
      await tx.query("update public.workspaces set owner_id = $2 where id = $1", [
        group,
        B,
      ]);
      await tx.query(
        "update public.workspace_members set role = 'admin' where workspace_id = $1 and user_id = $2",
        [group, A],
      );
      await tx.query(
        "update public.workspace_members set role = 'owner' where workspace_id = $1 and user_id = $2",
        [group, B],
      );
    });
    const [ws] = await db.rows<{ owner_id: string }>(
      "postgres",
      "select owner_id from public.workspaces where id = $1",
      [group],
    );
    expect(ws?.owner_id).toBe(B);
  });
});

describe("membership lifecycle", () => {
  it("a user cannot hold two active memberships in one workspace", async () => {
    const group = await db.createSharedWorkspace("group", A, [
      { userId: B, role: "member" },
    ]);
    await expectDbError(
      addMember(group, B, "admin"),
      /workspace_members_one_active_per_user/,
    );
  });

  it("a removed membership cannot be reactivated", async () => {
    const group = await db.createSharedWorkspace("group", A, [
      { userId: C, role: "member" },
    ]);
    await db.removeMember(group, C);
    await expectDbError(
      db.rows(
        "postgres",
        "update public.workspace_members set status = 'active', removed_at = null where workspace_id = $1 and user_id = $2",
        [group, C],
      ),
      /cannot be reactivated/,
    );
  });

  it("closed workspaces do not accept new members", async () => {
    const group = await db.createSharedWorkspace("group", A);
    await db.rows(
      "postgres",
      "update public.workspaces set status = 'closed', closed_at = now() where id = $1",
      [group],
    );
    await expectDbError(addMember(group, B, "member"), /closed workspace/);
  });
});

describe("workspace attributes", () => {
  it("only INR is accepted as workspace currency", async () => {
    await expectDbError(
      db.rows(
        "postgres",
        "insert into public.workspaces (type, name, owner_id, currency) values ('group', 'USD', $1, 'USD')",
        [A],
      ),
      /workspaces_currency_inr/,
    );
  });

  it("workspace type is immutable", async () => {
    const group = await db.createSharedWorkspace("group", A);
    await expectDbError(
      db.rows("postgres", "update public.workspaces set type = 'duo' where id = $1", [
        group,
      ]),
      /type cannot change/,
    );
  });
});
