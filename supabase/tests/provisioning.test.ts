import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { expectDbError, isRemote, TestDb } from "./harness";

let db: TestDb;

beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.close();
});

describe("personal workspace provisioning", () => {
  it("creates a profile, one Personal workspace, and an owner membership on signup", async () => {
    const userId = await db.createUser("new@example.test");

    const profiles = await db.rows(
      "postgres",
      "select * from public.profiles where id = $1",
      [userId],
    );
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toMatchObject({ timezone: "Asia/Kolkata", display_name: null });

    const workspaces = await db.rows<{ type: string; currency: string; name: string }>(
      "postgres",
      "select type, currency, name from public.workspaces where owner_id = $1",
      [userId],
    );
    expect(workspaces).toEqual([{ type: "personal", currency: "INR", name: "Personal" }]);

    const members = await db.rows<{ user_id: string; role: string; status: string }>(
      "postgres",
      `select m.user_id, m.role, m.status from public.workspace_members m
       join public.workspaces w on w.id = m.workspace_id where w.owner_id = $1`,
      [userId],
    );
    expect(members).toEqual([{ user_id: userId, role: "owner", status: "active" }]);
  });

  it("records audit events for provisioning", async () => {
    const userId = await db.createUser("audited@example.test");
    const actions = await db.rows<{ action: string }>(
      "postgres",
      "select action from public.audit_logs where actor_id = $1 order by id",
      [userId],
    );
    expect(actions.map((a) => a.action)).toEqual([
      "workspace.provisioned",
      "membership.created",
    ]);
  });

  it("takes a sanitized display name from signup metadata", async () => {
    const userId = await db.createUser("named@example.test", {
      display_name: `   ${"A".repeat(100)}   `,
    });
    const [profile] = await db.rows<{ display_name: string }>(
      "postgres",
      "select display_name from public.profiles where id = $1",
      [userId],
    );
    expect(profile?.display_name).toBe("A".repeat(80));
  });

  it("ensure_personal_workspace is idempotent and returns the existing workspace", async () => {
    const userId = await db.createUser("idem@example.test");
    const expected = await db.personalWorkspaceId(userId);

    for (let i = 0; i < 3; i++) {
      const [row] = await db.rows<{ id: string }>(
        { user: userId },
        "select public.ensure_personal_workspace() as id",
      );
      expect(row?.id).toBe(expected);
    }

    const [count] = await db.rows<{ n: number }>(
      "postgres",
      "select count(*)::int as n from public.workspaces where owner_id = $1 and type = 'personal'",
      [userId],
    );
    expect(count?.n).toBe(1);
  });

  // Needs ALTER on auth.users, which the hosted `postgres` role does not own.
  it.skipIf(isRemote)(
    "ensure_personal_workspace repairs a user created without provisioning",
    async () => {
      const userId = await db.as("postgres", async (tx) => {
        await tx.exec("alter table auth.users disable trigger on_auth_user_created");
        const r = await tx.query<{ id: string }>(
          "insert into auth.users (email) values ('legacy@example.test') returning id",
        );
        await tx.exec("alter table auth.users enable trigger on_auth_user_created");
        return r.rows[0]!.id;
      });

      const [row] = await db.rows<{ id: string }>(
        { user: userId },
        "select public.ensure_personal_workspace() as id",
      );
      expect(row?.id).toBe(await db.personalWorkspaceId(userId));
    },
  );

  it("refuses anonymous callers", async () => {
    await expectDbError(
      db.rows("anon", "select public.ensure_personal_workspace()"),
      /permission denied/,
    );
  });

  it("cannot provision for another user: the private function is not executable", async () => {
    const a = await db.createUser("caller@example.test");
    await expectDbError(
      db.rows(
        { user: a },
        "select private.provision_personal_workspace(gen_random_uuid())",
      ),
      /permission denied/,
    );
  });
});
