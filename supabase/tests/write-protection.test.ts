import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { expectDbError, TestDb } from "./harness";

let db: TestDb;
let A: string, B: string, C: string;
let personalA: string, group: string;

const DENIED = /permission denied/;

beforeAll(async () => {
  db = await TestDb.create();
  A = await db.createUser("owner@example.test");
  B = await db.createUser("admin@example.test");
  C = await db.createUser("member@example.test");
  personalA = await db.personalWorkspaceId(A);
  group = await db.createSharedWorkspace("group", A, [
    { userId: B, role: "admin" },
    { userId: C, role: "member" },
  ]);
});

afterAll(async () => {
  await db.close();
});

describe("clients cannot write workspaces directly", () => {
  it("cannot create a workspace", async () => {
    await expectDbError(
      db.rows(
        { user: C },
        "insert into public.workspaces (type, name, owner_id) values ('group', 'x', $1)",
        [C],
      ),
      DENIED,
    );
  });

  it("cannot rename a workspace, even as owner", async () => {
    await expectDbError(
      db.rows(
        { user: A },
        "update public.workspaces set name = 'renamed' where id = $1",
        [group],
      ),
      DENIED,
    );
  });

  it("cannot delete a workspace", async () => {
    await expectDbError(
      db.rows({ user: A }, "delete from public.workspaces where id = $1", [group]),
      DENIED,
    );
  });
});

describe("clients cannot change memberships directly", () => {
  it("a member cannot elevate their own role", async () => {
    await expectDbError(
      db.rows(
        { user: C },
        "update public.workspace_members set role = 'admin' where workspace_id = $1 and user_id = $2",
        [group, C],
      ),
      DENIED,
    );
  });

  it("an admin cannot make themselves owner", async () => {
    await expectDbError(
      db.rows(
        { user: B },
        "update public.workspace_members set role = 'owner' where workspace_id = $1 and user_id = $2",
        [group, B],
      ),
      DENIED,
    );
  });

  it("a user cannot join a workspace by inserting a membership", async () => {
    const outsider = await db.createUser("outsider@example.test");
    await expectDbError(
      db.rows(
        { user: outsider },
        "insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')",
        [group, outsider],
      ),
      DENIED,
    );
  });

  it("a member cannot remove another member", async () => {
    await expectDbError(
      db.rows(
        { user: C },
        "update public.workspace_members set status = 'removed', removed_at = now() where user_id = $1",
        [B],
      ),
      DENIED,
    );
    await expectDbError(
      db.rows({ user: C }, "delete from public.workspace_members where user_id = $1", [
        B,
      ]),
      DENIED,
    );
  });

  it("memberships are unchanged after the attempts above", async () => {
    const rows = await db.rows<{ user_id: string; role: string; status: string }>(
      "postgres",
      "select user_id, role, status from public.workspace_members where workspace_id = $1 order by role",
      [group],
    );
    expect(rows).toEqual([
      { user_id: A, role: "owner", status: "active" },
      { user_id: B, role: "admin", status: "active" },
      { user_id: C, role: "member", status: "active" },
    ]);
  });
});

describe("audit logs", () => {
  it("clients cannot insert, update, or delete audit logs", async () => {
    await expectDbError(
      db.rows(
        { user: A },
        "insert into public.audit_logs (workspace_id, action, entity_type) values ($1, 'x.y', 'x')",
        [personalA],
      ),
      DENIED,
    );
    await expectDbError(
      db.rows({ user: A }, "update public.audit_logs set action = 'x.y'"),
      DENIED,
    );
    await expectDbError(db.rows({ user: A }, "delete from public.audit_logs"), DENIED);
  });

  it("audit logs are append-only even for privileged roles", async () => {
    await expectDbError(
      db.rows("service_role", "update public.audit_logs set action = 'tampered.event'"),
      /append-only/,
    );
    await expectDbError(
      db.rows("postgres", "delete from public.audit_logs"),
      /append-only/,
    );
    await expectDbError(db.rows("postgres", "truncate public.audit_logs"), /append-only/);
  });

  it("clients cannot call the audit writer", async () => {
    await expectDbError(
      db.rows(
        { user: A },
        "select private.write_audit_log($1, $2, 'fake.event', 'workspace', $1, '{}'::jsonb)",
        [personalA, A],
      ),
      DENIED,
    );
  });
});

describe("profiles", () => {
  it("users can update their own display name and timezone", async () => {
    await db.rows(
      { user: A },
      "update public.profiles set display_name = 'Asha', timezone = 'Europe/London' where id = $1",
      [A],
    );
    const [row] = await db.rows<{ display_name: string; timezone: string }>(
      { user: A },
      "select display_name, timezone from public.profiles",
    );
    expect(row).toEqual({ display_name: "Asha", timezone: "Europe/London" });
  });

  it("updating another user's profile affects no rows", async () => {
    const rows = await db.rows(
      { user: A },
      "update public.profiles set display_name = 'hijacked' where id = $1 returning id",
      [B],
    );
    expect(rows).toEqual([]);
    const [b] = await db.rows<{ display_name: string | null }>(
      "postgres",
      "select display_name from public.profiles where id = $1",
      [B],
    );
    expect(b?.display_name).toBeNull();
  });

  it("users cannot change their profile id or avatar path directly", async () => {
    await expectDbError(
      db.rows({ user: A }, "update public.profiles set id = $1 where id = $2", [B, A]),
      DENIED,
    );
    await expectDbError(
      db.rows({ user: A }, "update public.profiles set avatar_path = 'x' where id = $1", [
        A,
      ]),
      DENIED,
    );
  });

  it("rejects invalid timezones and untrimmed display names", async () => {
    await expectDbError(
      db.rows(
        { user: A },
        "update public.profiles set timezone = 'Mars/Olympus' where id = $1",
        [A],
      ),
      /invalid timezone/,
    );
    await expectDbError(
      db.rows(
        { user: A },
        "update public.profiles set display_name = '  padded ' where id = $1",
        [A],
      ),
      /profiles_display_name_valid/,
    );
  });

  it("users cannot insert or delete profiles", async () => {
    await expectDbError(
      db.rows({ user: A }, "insert into public.profiles (id) values (gen_random_uuid())"),
      DENIED,
    );
    await expectDbError(
      db.rows({ user: A }, "delete from public.profiles where id = $1", [A]),
      DENIED,
    );
  });
});
