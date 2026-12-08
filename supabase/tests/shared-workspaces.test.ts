import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { expectDbError, type Role, TestDb } from "./harness";

/** Phase 4 (ADR 0005): shared workspaces, members, invitations. */
let db: TestDb;
let A: string, B: string, C: string, D: string, U: string;

const key = () => randomUUID();

async function call<T = unknown>(role: Role, fn: string, args: Record<string, unknown>) {
  const names = Object.keys(args);
  const [row] = await db.rows<{ result: T }>(
    role,
    `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as result`,
    names.map((n) => args[n]),
  );
  return row!.result;
}

async function tableCall<T>(role: Role, fn: string, args: Record<string, unknown>) {
  const names = Object.keys(args);
  return db.rows<T>(
    role,
    `select * from public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")})`,
    names.map((n) => args[n]),
  );
}

const create = (
  user: string,
  type: "duo" | "group",
  name = `${type} ${key().slice(0, 4)}`,
) =>
  call<string>({ user }, "create_shared_workspace", {
    p_type: type,
    p_name: name,
    p_idempotency_key: key(),
  });

async function invite(
  user: string,
  ws: string,
  role = "member",
  email: string | null = null,
) {
  const [row] = await tableCall<{ invitation_id: string; token: string }>(
    { user },
    "create_invitation",
    { p_workspace_id: ws, p_email: email, p_role: role },
  );
  return row!;
}

const accept = (user: string, token: string) =>
  call<string>({ user }, "accept_invitation", { p_token: token });

async function roleOf(ws: string, user: string) {
  const [row] = await db.rows<{ role: string; status: string }>(
    "postgres",
    `select role, status from public.workspace_members
     where workspace_id = $1 and user_id = $2 order by created_at desc limit 1`,
    [ws, user],
  );
  return row;
}

async function canSee(user: string, ws: string) {
  const rows = await db.rows({ user }, "select id from public.workspaces where id = $1", [
    ws,
  ]);
  return rows.length === 1;
}

/** Group owned by A with B as admin and C as member. */
async function groupABC() {
  const ws = await create(A, "group");
  await accept(B, (await invite(A, ws, "admin")).token);
  await accept(C, (await invite(A, ws, "member")).token);
  return ws;
}

beforeAll(async () => {
  db = await TestDb.create();
  A = await db.createUser("sw-a@example.test", { display_name: "Asha" });
  B = await db.createUser("sw-b@example.test", { display_name: "Bala" });
  C = await db.createUser("sw-c@example.test", { display_name: "Chitra" });
  D = await db.createUser("sw-d@example.test", { display_name: "Dev" });
  U = await db.createUser("sw-u@example.test", {}, { confirmed: false });
});

afterAll(async () => {
  await db.close();
});

describe("creating shared workspaces", () => {
  it("a confirmed user creates a Duo or Group and becomes its owner", async () => {
    const duo = await create(A, "duo", "Home");
    const group = await create(A, "group", "Trip");
    for (const ws of [duo, group]) {
      expect(await roleOf(ws, A)).toEqual({ role: "owner", status: "active" });
      expect(await canSee(A, ws)).toBe(true);
      expect(await canSee(B, ws)).toBe(false);
    }
    const audit = await db.rows<{ action: string }>(
      { user: A },
      "select action from public.audit_logs where workspace_id = $1 order by id",
      [duo],
    );
    expect(audit.map((r) => r.action)).toEqual([
      "workspace.created",
      "membership.created",
    ]);
  });

  it("is idempotent per key", async () => {
    const k = key();
    const args = { p_type: "group", p_name: "Once", p_idempotency_key: k };
    const first = await call<string>({ user: A }, "create_shared_workspace", args);
    const again = await call<string>({ user: A }, "create_shared_workspace", args);
    expect(again).toBe(first);
  });

  it("refuses Personal, blank names, unconfirmed users and anonymous callers", async () => {
    await expectDbError(
      call({ user: A }, "create_shared_workspace", {
        p_type: "personal",
        p_name: "x",
        p_idempotency_key: key(),
      }),
      /duo or group/,
    );
    await expectDbError(create(A, "group", "   "), /1 to 100 characters/);
    await expectDbError(create(U, "group"), /confirm your email/);
    await expectDbError(
      call("anon", "create_shared_workspace", {
        p_type: "group",
        p_name: "x",
        p_idempotency_key: key(),
      }),
      /permission denied/,
    );
  });

  it("clients still cannot insert workspaces or memberships directly", async () => {
    await expectDbError(
      db.rows(
        { user: A },
        "insert into public.workspaces (type, name, owner_id) values ('group', 'x', $1)",
        [A],
      ),
      /permission denied/,
    );
  });

  it("owners and admins rename; members cannot", async () => {
    const ws = await groupABC();
    await call({ user: B }, "update_workspace", {
      p_workspace_id: ws,
      p_name: "Renamed",
    });
    await expectDbError(
      call({ user: C }, "update_workspace", { p_workspace_id: ws, p_name: "Nope" }),
      /not authorized/,
    );
    const [row] = await db.rows<{ name: string }>(
      { user: C },
      "select name from public.workspaces where id = $1",
      [ws],
    );
    expect(row!.name).toBe("Renamed");
  });
});

describe("invitations", () => {
  it("stores only a sha256 hash of a high-entropy, URL-safe token", async () => {
    const ws = await create(A, "group");
    const { invitation_id, token } = await invite(A, ws);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [row] = await db.rows<{ matches: boolean; contains: boolean }>(
      "postgres",
      `select token_hash = sha256(convert_to($2, 'UTF8')) as matches,
              position(convert_to($2, 'UTF8') in token_hash) > 0 as contains
       from public.invitations where id = $1`,
      [invitation_id, token],
    );
    expect(row).toEqual({ matches: true, contains: false });
  });

  it("owners and admins see invitations without the hash; members and outsiders see none", async () => {
    const ws = await groupABC();
    const { invitation_id } = await invite(A, ws, "member", "someone@example.test");
    const asAdmin = await db.rows(
      { user: B },
      "select id, email from public.invitations where id = $1",
      [invitation_id],
    );
    expect(asAdmin).toHaveLength(1);
    await expectDbError(
      db.rows({ user: A }, "select token_hash from public.invitations"),
      /permission denied/,
    );
    for (const user of [C, D]) {
      const rows = await db.rows(
        { user },
        "select id from public.invitations where id = $1",
        [invitation_id],
      );
      expect(rows).toEqual([]);
    }
  });

  it("enforces who may invite and which roles", async () => {
    const ws = await groupABC();
    await invite(B, ws, "member"); // admin may invite members
    await expectDbError(invite(B, ws, "admin"), /cannot invite someone with that role/);
    await expectDbError(invite(A, ws, "owner"), /cannot invite someone with that role/);
    await expectDbError(invite(C, ws, "member"), /not authorized/);
    await expectDbError(invite(D, ws, "member"), /not authorized/);
    await expectDbError(invite(A, await db.personalWorkspaceId(A)), /Duo or Group/);
  });

  it("preview shows the space before acceptance and nothing for bad tokens", async () => {
    const ws = await create(A, "group", "Flatmates");
    const { token } = await invite(A, ws, "member", "sw-d@example.test");
    const [preview] = await tableCall<Record<string, unknown>>(
      { user: D },
      "preview_invitation",
      { p_token: token },
    );
    expect(preview).toMatchObject({
      workspace_name: "Flatmates",
      workspace_type: "group",
      role: "member",
      inviter_name: "Asha",
      email_bound: true,
      email_matches: true,
      already_member: false,
    });
    const [forOther] = await tableCall<{ email_matches: boolean }>(
      { user: C },
      "preview_invitation",
      { p_token: token },
    );
    expect(forOther!.email_matches).toBe(false);
    expect(
      await tableCall({ user: D }, "preview_invitation", { p_token: "x".repeat(43) }),
    ).toEqual([]);
    expect(
      await tableCall({ user: D }, "preview_invitation", { p_token: "bad" }),
    ).toEqual([]);
    await expectDbError(
      tableCall("anon", "preview_invitation", { p_token: token }),
      /permission denied/,
    );
  });

  it("acceptance creates the membership once; the token cannot be reused", async () => {
    const ws = await create(A, "group");
    const { token } = await invite(A, ws, "admin");
    expect(await accept(B, token)).toBe(ws);
    expect(await roleOf(ws, B)).toEqual({ role: "admin", status: "active" });
    await expectDbError(accept(C, token), /invalid or has expired/);
    await expectDbError(accept(B, token), /invalid or has expired/);
  });

  it("email-bound invitations only work for that confirmed address", async () => {
    const ws = await create(A, "group");
    const { token } = await invite(A, ws, "member", "  SW-D@Example.test ");
    await expectDbError(accept(C, token), /different email address/);
    await expectDbError(
      call({ user: C }, "decline_invitation", { p_token: token }),
      /different email address/,
    );
    expect(await accept(D, token)).toBe(ws);
  });

  it("unconfirmed users cannot accept", async () => {
    const ws = await create(A, "group");
    const { token } = await invite(A, ws);
    await expectDbError(accept(U, token), /confirm your email/);
  });

  it("revoked, declined and expired invitations cannot be accepted", async () => {
    const ws = await create(A, "group");
    const revoked = await invite(A, ws);
    await call({ user: A }, "revoke_invitation", {
      p_invitation_id: revoked.invitation_id,
    });
    await expectDbError(accept(B, revoked.token), /invalid or has expired/);

    const declined = await invite(A, ws);
    await call({ user: C }, "decline_invitation", { p_token: declined.token });
    await expectDbError(accept(C, declined.token), /invalid or has expired/);

    const token = "e".repeat(43);
    await db.rows(
      "postgres",
      `insert into public.invitations (workspace_id, role, token_hash, expires_at, created_by, created_at)
       values ($1, 'member', sha256(convert_to($2, 'UTF8')), now() - interval '1 day', $3, now() - interval '8 days')`,
      [ws, token, A],
    );
    await expectDbError(accept(B, token), /invalid or has expired/);
  });

  it("resend replaces the token; the old link stops working", async () => {
    const ws = await create(A, "group");
    const old = await invite(A, ws, "member", "resend@example.test");
    const [fresh] = await tableCall<{ token: string }>({ user: A }, "resend_invitation", {
      p_invitation_id: old.invitation_id,
    });
    expect(fresh!.token).not.toBe(old.token);
    await expectDbError(
      call({ user: A }, "revoke_invitation", { p_invitation_id: old.invitation_id }),
      /no longer open/,
    );
    const rows = await tableCall({ user: B }, "preview_invitation", {
      p_token: old.token,
    });
    expect(rows).toEqual([]);
  });

  it("one open invitation per email; admins cannot manage admin invitations", async () => {
    const ws = await groupABC();
    await invite(A, ws, "member", "dup@example.test");
    await expectDbError(
      invite(A, ws, "member", "dup@example.test"),
      /already has a pending/,
    );
    const adminInvite = await invite(A, ws, "admin");
    await expectDbError(
      call({ user: B }, "revoke_invitation", {
        p_invitation_id: adminInvite.invitation_id,
      }),
      /cannot manage this invitation/,
    );
  });

  it("invitations are immutable to clients and to resolved rows", async () => {
    const ws = await create(A, "group");
    const { invitation_id, token } = await invite(A, ws);
    await expectDbError(
      db.rows({ user: A }, "update public.invitations set role = 'admin' where id = $1", [
        invitation_id,
      ]),
      /permission denied/,
    );
    await accept(B, token);
    await expectDbError(
      db.rows(
        "postgres",
        "update public.invitations set revoked_at = now(), revoked_by = $2, accepted_at = null, accepted_by = null where id = $1",
        [invitation_id, A],
      ),
      /immutable/,
    );
    await expectDbError(
      db.rows("postgres", "delete from public.invitations where id = $1", [
        invitation_id,
      ]),
      /cannot be deleted/,
    );
  });

  it("existing members get a clear error", async () => {
    const ws = await groupABC();
    const { token } = await invite(A, ws);
    await expectDbError(accept(C, token), /already a member/);
  });
});

describe("Duo limit", () => {
  it("a Duo holds the owner plus one partner, counting pending invitations", async () => {
    const duo = await create(A, "duo");
    const pending = await invite(A, duo);
    await expectDbError(invite(A, duo), /room for one partner/);
    await accept(B, pending.token);
    await expectDbError(invite(A, duo), /room for one partner/);
  });

  it("the membership trigger still refuses a third member", async () => {
    const duo = await create(A, "duo");
    await accept(B, (await invite(A, duo)).token);
    const token = "d".repeat(43);
    await db.rows(
      "postgres",
      `insert into public.invitations (workspace_id, role, token_hash, expires_at, created_by)
       values ($1, 'member', sha256(convert_to($2, 'UTF8')), now() + interval '1 day', $3)`,
      [duo, token, A],
    );
    await expectDbError(accept(C, token), /more than two active members/);
  });
});

describe("roles", () => {
  it("the owner promotes and demotes; changes are audited", async () => {
    const ws = await groupABC();
    await call({ user: A }, "change_member_role", {
      p_workspace_id: ws,
      p_user_id: C,
      p_role: "admin",
    });
    expect((await roleOf(ws, C))!.role).toBe("admin");
    await call({ user: A }, "change_member_role", {
      p_workspace_id: ws,
      p_user_id: C,
      p_role: "member",
    });
    expect((await roleOf(ws, C))!.role).toBe("member");
    const audit = await db.rows<{ metadata: { from: string; to: string } }>(
      { user: A },
      "select metadata from public.audit_logs where workspace_id = $1 and action = 'membership.role_changed' order by id",
      [ws],
    );
    expect(audit.map((r) => r.metadata)).toEqual([
      { from: "member", to: "admin" },
      { from: "admin", to: "member" },
    ]);
  });

  it("nobody elevates themselves or grants owner", async () => {
    const ws = await groupABC();
    for (const [user, role] of [
      [C, "admin"],
      [B, "owner"],
      [A, "admin"],
    ] as const) {
      await expectDbError(
        call({ user }, "change_member_role", {
          p_workspace_id: ws,
          p_user_id: user,
          p_role: role,
        }),
        /not authorized|your own membership/,
      );
    }
    await expectDbError(
      call({ user: A }, "change_member_role", {
        p_workspace_id: ws,
        p_user_id: C,
        p_role: "owner",
      }),
      /cannot assign that role/,
    );
    expect((await roleOf(ws, A))!.role).toBe("owner");
  });

  it("admins cannot promote, or act on admins and the owner", async () => {
    const ws = await groupABC();
    await expectDbError(
      call({ user: B }, "change_member_role", {
        p_workspace_id: ws,
        p_user_id: C,
        p_role: "admin",
      }),
      /cannot assign that role/,
    );
    await expectDbError(
      call({ user: B }, "change_member_role", {
        p_workspace_id: ws,
        p_user_id: A,
        p_role: "member",
      }),
      /lower role than yours/,
    );
    await expectDbError(
      call({ user: C }, "change_member_role", {
        p_workspace_id: ws,
        p_user_id: B,
        p_role: "member",
      }),
      /not authorized/,
    );
  });

  it("admins cannot demote or remove other admins", async () => {
    const ws = await groupABC();
    await call({ user: A }, "change_member_role", {
      p_workspace_id: ws,
      p_user_id: C,
      p_role: "admin",
    });
    await expectDbError(
      call({ user: B }, "change_member_role", {
        p_workspace_id: ws,
        p_user_id: C,
        p_role: "member",
      }),
      /lower role than yours/,
    );
    await expectDbError(
      call({ user: B }, "remove_member", { p_workspace_id: ws, p_user_id: C }),
      /lower role than yours/,
    );
  });

  it("outsiders cannot manage members", async () => {
    const ws = await groupABC();
    await expectDbError(
      call({ user: D }, "remove_member", { p_workspace_id: ws, p_user_id: C }),
      /not authorized/,
    );
  });
});

describe("removal, leaving and rejoining", () => {
  it("admins remove members but not admins; the owner removes admins", async () => {
    const ws = await groupABC();
    await expectDbError(
      call({ user: B }, "remove_member", { p_workspace_id: ws, p_user_id: A }),
      /lower role than yours/,
    );
    await call({ user: B }, "remove_member", { p_workspace_id: ws, p_user_id: C });
    expect(await roleOf(ws, C)).toEqual({ role: "member", status: "removed" });
    expect(await canSee(C, ws)).toBe(false);
    await call({ user: A }, "remove_member", { p_workspace_id: ws, p_user_id: B });
    expect(await canSee(B, ws)).toBe(false);
  });

  it("a removed member can rejoin only through a new invitation", async () => {
    const ws = await groupABC();
    await call({ user: A }, "remove_member", { p_workspace_id: ws, p_user_id: C });
    await accept(C, (await invite(A, ws)).token);
    const rows = await db.rows<{ status: string }>(
      "postgres",
      "select status from public.workspace_members where workspace_id = $1 and user_id = $2 order by created_at",
      [ws, C],
    );
    expect(rows.map((r) => r.status)).toEqual(["removed", "active"]);
  });

  it("members leave; the owner must transfer ownership first", async () => {
    const ws = await groupABC();
    await call({ user: C }, "leave_workspace", { p_workspace_id: ws });
    expect(await canSee(C, ws)).toBe(false);
    await expectDbError(
      call({ user: A }, "leave_workspace", { p_workspace_id: ws }),
      /transfer ownership/,
    );
    await expectDbError(
      call({ user: A }, "leave_workspace", {
        p_workspace_id: await db.personalWorkspaceId(A),
      }),
      /transfer ownership|Duo or Group/,
    );
  });
});

describe("ownership transfer and closure", () => {
  it("the owner hands over; the previous owner becomes admin", async () => {
    const ws = await groupABC();
    await call({ user: A }, "transfer_ownership", {
      p_workspace_id: ws,
      p_new_owner_id: C,
    });
    expect((await roleOf(ws, C))!.role).toBe("owner");
    expect((await roleOf(ws, A))!.role).toBe("admin");
    const [w] = await db.rows<{ owner_id: string }>(
      "postgres",
      "select owner_id from public.workspaces where id = $1",
      [ws],
    );
    expect(w!.owner_id).toBe(C);
    await call({ user: A }, "leave_workspace", { p_workspace_id: ws });
  });

  it("only the owner transfers, and only to an active member", async () => {
    const ws = await groupABC();
    await expectDbError(
      call({ user: B }, "transfer_ownership", { p_workspace_id: ws, p_new_owner_id: B }),
      /not authorized/,
    );
    await expectDbError(
      call({ user: A }, "transfer_ownership", { p_workspace_id: ws, p_new_owner_id: D }),
      /active member/,
    );
    await expectDbError(
      call({ user: A }, "transfer_ownership", {
        p_workspace_id: await db.personalWorkspaceId(A),
        p_new_owner_id: B,
      }),
      /Duo or Group/,
    );
  });

  it("closing makes the space read-only and revokes pending invitations", async () => {
    const ws = await groupABC();
    const pending = await invite(A, ws);
    await expectDbError(
      call({ user: B }, "close_workspace", { p_workspace_id: ws }),
      /not authorized/,
    );
    await call({ user: A }, "close_workspace", { p_workspace_id: ws });

    expect(await canSee(C, ws)).toBe(true);
    await expectDbError(accept(D, pending.token), /invalid or has expired/);
    await expectDbError(invite(A, ws), /not authorized/);
    await expectDbError(
      call({ user: A }, "create_account", {
        p_workspace_id: ws,
        p_name: "Pool",
        p_type: "bank",
        p_opening_balance_paise: 0,
        p_opening_date: new Date().toISOString().slice(0, 10),
        p_idempotency_key: key(),
      }),
      /not authorized/,
    );
    await expectDbError(
      call({ user: A }, "close_workspace", {
        p_workspace_id: await db.personalWorkspaceId(A),
      }),
      /Duo or Group/,
    );
  });
});

describe("member directory", () => {
  it("shows co-member names and roles, never emails, to members only", async () => {
    const ws = await groupABC();
    const rows = await tableCall<Record<string, unknown>>(
      { user: C },
      "workspace_member_directory",
      {
        p_workspace_id: ws,
      },
    );
    expect(rows.map((r) => [r.display_name, r.role])).toEqual([
      ["Asha", "owner"],
      ["Bala", "admin"],
      ["Chitra", "member"],
    ]);
    expect(Object.keys(rows[0]!)).not.toContain("email");
    expect(
      await tableCall({ user: D }, "workspace_member_directory", { p_workspace_id: ws }),
    ).toEqual([]);
  });

  it("an admin of a shared space still cannot read members' Personal workspaces", async () => {
    await groupABC();
    const personalC = await db.personalWorkspaceId(C);
    expect(await canSee(B, personalC)).toBe(false);
    expect(
      await tableCall({ user: B }, "workspace_member_directory", {
        p_workspace_id: personalC,
      }),
    ).toEqual([]);
  });
});
