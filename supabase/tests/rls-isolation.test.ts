import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TestDb } from "./harness";

/**
 * Security matrix from docs/SECURITY.md §9 and docs/TESTING.md §4.
 *
 *   Users A, B, C, D.  Duo(A owner, B member).
 *   Group(A owner, B admin, C member).  Unrelated Duo(C owner, D member).
 */
let db: TestDb;
let A: string, B: string, C: string, D: string;
let personalA: string, personalB: string, personalC: string;
let duoAB: string, groupABC: string, duoCD: string;

async function visibleWorkspaceIds(user: string): Promise<string[]> {
  const rows = await db.rows<{ id: string }>(
    { user },
    "select id from public.workspaces",
  );
  return rows.map((r) => r.id).sort();
}

beforeAll(async () => {
  db = await TestDb.create();
  A = await db.createUser("a@example.test");
  B = await db.createUser("b@example.test");
  C = await db.createUser("c@example.test");
  D = await db.createUser("d@example.test");
  personalA = await db.personalWorkspaceId(A);
  personalB = await db.personalWorkspaceId(B);
  personalC = await db.personalWorkspaceId(C);
  duoAB = await db.createSharedWorkspace("duo", A, [{ userId: B, role: "member" }]);
  groupABC = await db.createSharedWorkspace("group", A, [
    { userId: B, role: "admin" },
    { userId: C, role: "member" },
  ]);
  duoCD = await db.createSharedWorkspace("duo", C, [{ userId: D, role: "member" }]);
});

afterAll(async () => {
  await db.close();
});

describe("Personal workspace privacy", () => {
  it("User A sees only their own Personal workspace", async () => {
    const ids = await visibleWorkspaceIds(A);
    expect(ids).toContain(personalA);
    expect(ids).not.toContain(personalB);
    expect(ids).not.toContain(personalC);
  });

  it("an Admin of a shared workspace cannot read members' Personal workspaces", async () => {
    const ids = await visibleWorkspaceIds(B);
    expect(ids).not.toContain(personalA);
    expect(ids).not.toContain(personalC);
  });

  it("an Owner of a shared workspace cannot read members' Personal workspaces", async () => {
    expect(await visibleWorkspaceIds(A)).not.toContain(personalB);
  });

  it("Personal memberships are invisible to other users", async () => {
    const rows = await db.rows(
      { user: B },
      "select * from public.workspace_members where workspace_id = $1",
      [personalA],
    );
    expect(rows).toEqual([]);
  });
});

describe("shared workspace isolation", () => {
  it("Duo members can access their Duo", async () => {
    expect(await visibleWorkspaceIds(A)).toContain(duoAB);
    expect(await visibleWorkspaceIds(B)).toContain(duoAB);
  });

  it("non-members cannot read a Duo", async () => {
    expect(await visibleWorkspaceIds(C)).not.toContain(duoAB);
    expect(await visibleWorkspaceIds(A)).not.toContain(duoCD);
    expect(await visibleWorkspaceIds(B)).not.toContain(duoCD);
  });

  it("each user sees exactly their authorized workspaces", async () => {
    expect(await visibleWorkspaceIds(A)).toEqual([personalA, duoAB, groupABC].sort());
    expect(await visibleWorkspaceIds(B)).toEqual([personalB, duoAB, groupABC].sort());
    expect(await visibleWorkspaceIds(C)).toEqual([personalC, groupABC, duoCD].sort());
  });

  it("members see memberships of their own workspaces only", async () => {
    const rows = await db.rows<{ workspace_id: string }>(
      { user: C },
      "select distinct workspace_id from public.workspace_members",
    );
    expect(rows.map((r) => r.workspace_id).sort()).toEqual(
      [personalC, groupABC, duoCD].sort(),
    );
  });

  it("a user outside A's workspaces sees none of them", async () => {
    const ids = await visibleWorkspaceIds(D);
    for (const id of [personalA, personalB, duoAB, groupABC]) {
      expect(ids).not.toContain(id);
    }
  });
});

describe("forged identifiers", () => {
  it("selecting another workspace by id returns nothing", async () => {
    const rows = await db.rows(
      { user: C },
      "select * from public.workspaces where id = $1",
      [duoAB],
    );
    expect(rows).toEqual([]);
  });

  it("a forged JWT subject for a non-existent user sees nothing", async () => {
    const ghost = "00000000-0000-4000-8000-000000000000";
    expect(await db.rows({ user: ghost }, "select * from public.workspaces")).toEqual([]);
    expect(
      await db.rows({ user: ghost }, "select * from public.workspace_members"),
    ).toEqual([]);
    expect(await db.rows({ user: ghost }, "select * from public.profiles")).toEqual([]);
  });

  it("RLS helper functions only answer for the caller", async () => {
    const [row] = await db.rows<{ member: boolean }>(
      { user: C },
      "select private.is_active_member($1) as member",
      [duoAB],
    );
    expect(row?.member).toBe(false);
  });
});

describe("anonymous access", () => {
  it.each(["profiles", "workspaces", "workspace_members", "audit_logs"])(
    "anon cannot read %s",
    async (table) => {
      await expect(db.rows("anon", `select * from public.${table}`)).rejects.toThrow(
        /permission denied/,
      );
    },
  );
});

describe("profiles", () => {
  it("users read only their own profile", async () => {
    const rows = await db.rows<{ id: string }>(
      { user: A },
      "select id from public.profiles",
    );
    expect(rows.map((r) => r.id)).toEqual([A]);
  });
});

describe("audit log visibility", () => {
  it("owners see their own workspace events; other users do not", async () => {
    const own = await db.rows(
      { user: A },
      "select 1 from public.audit_logs where workspace_id = $1",
      [personalA],
    );
    expect(own.length).toBeGreaterThan(0);

    const foreign = await db.rows(
      { user: B },
      "select 1 from public.audit_logs where workspace_id = $1",
      [personalA],
    );
    expect(foreign).toEqual([]);
  });

  it("admins can read shared workspace audit logs; plain members cannot", async () => {
    await db.rows(
      "postgres",
      "select private.write_audit_log($1, $2, 'workspace.updated', 'workspace', $1, '{}'::jsonb)",
      [groupABC, A],
    );
    const asMember = await db.rows(
      { user: C },
      "select 1 from public.audit_logs where workspace_id = $1",
      [groupABC],
    );
    expect(asMember).toEqual([]);
    const asAdmin = await db.rows(
      { user: B },
      "select 1 from public.audit_logs where workspace_id = $1",
      [groupABC],
    );
    expect(asAdmin.length).toBeGreaterThan(0);
  });
});

describe("member removal", () => {
  it("a removed member immediately loses access", async () => {
    const E = await db.createUser("e@example.test");
    const group = await db.createSharedWorkspace("group", A, [
      { userId: E, role: "member" },
    ]);
    expect(await visibleWorkspaceIds(E)).toContain(group);

    await db.removeMember(group, E);

    expect(await visibleWorkspaceIds(E)).not.toContain(group);
    const memberships = await db.rows(
      { user: E },
      "select * from public.workspace_members where workspace_id = $1",
      [group],
    );
    expect(memberships).toEqual([]);
  });

  it("removal preserves the historical membership row for remaining members", async () => {
    const F = await db.createUser("f@example.test");
    const group = await db.createSharedWorkspace("group", A, [
      { userId: F, role: "member" },
    ]);
    await db.removeMember(group, F);
    const rows = await db.rows<{ status: string }>(
      { user: A },
      "select status from public.workspace_members where workspace_id = $1 and user_id = $2",
      [group, F],
    );
    expect(rows).toEqual([{ status: "removed" }]);
  });
});
