import { randomUUID } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { contributionSchema } from "@/modules/transactions/schemas";
import { friendlyWorkspaceError } from "@/modules/workspaces/errors";
import {
  changeRoleSchema,
  createSpaceSchema,
  invitationSchema,
  invitationTokenSchema,
  renameSpaceSchema,
} from "@/modules/workspaces/schemas";

// scope.ts is server code; only its pure helpers are tested here.
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/modules/workspaces/authorization", () => ({
  checkWorkspaceMembership: vi.fn(),
  requireWorkspaceMembership: vi.fn(),
}));
vi.mock("@/modules/workspaces/queries", () => ({ getPersonalWorkspace: vi.fn() }));

const { canManageSetup, canRecord, scopeBase, scopeHome, scopePath } =
  await import("@/modules/workspaces/scope");

const id = () => randomUUID();

describe("workspace scope helpers", () => {
  it("keeps Personal screens at the top level and shared ones under /spaces", () => {
    const ws = id();
    expect(scopeBase("personal", ws)).toBe("");
    expect(scopeBase("duo", ws)).toBe(`/spaces/${ws}`);
    expect(scopePath({ base: "" }, "/accounts")).toBe("/accounts");
    expect(scopePath({ base: `/spaces/${ws}` }, "/transactions/new")).toBe(
      `/spaces/${ws}/transactions/new`,
    );
    expect(scopeHome({ type: "personal", id: ws })).toBe("/personal");
    expect(scopeHome({ type: "group", id: ws })).toBe(`/spaces/${ws}`);
  });

  it("lets owners and admins set up, everyone record, and nobody write when closed", () => {
    expect(canManageSetup({ role: "owner", closed: false })).toBe(true);
    expect(canManageSetup({ role: "admin", closed: false })).toBe(true);
    expect(canManageSetup({ role: "member", closed: false })).toBe(false);
    expect(canManageSetup({ role: "owner", closed: true })).toBe(false);
    expect(canRecord({ closed: false })).toBe(true);
    expect(canRecord({ closed: true })).toBe(false);
  });
});

describe("shared workspace schemas", () => {
  it("creates only Duo or Group spaces with a trimmed name", () => {
    const ok = createSpaceSchema.parse({
      type: "duo",
      name: "  Home  ",
      idempotencyKey: id(),
    });
    expect(ok.name).toBe("Home");
    for (const type of ["personal", "owner", ""]) {
      expect(
        createSpaceSchema.safeParse({ type, name: "x", idempotencyKey: id() }).success,
      ).toBe(false);
    }
    expect(
      createSpaceSchema.safeParse({ type: "group", name: "   ", idempotencyKey: id() })
        .success,
    ).toBe(false);
    expect(renameSpaceSchema.safeParse({ name: "x".repeat(101) }).success).toBe(false);
  });

  it("never lets a form grant the owner role", () => {
    expect(invitationSchema.safeParse({ email: "", role: "owner" }).success).toBe(false);
    expect(changeRoleSchema.safeParse({ userId: id(), role: "owner" }).success).toBe(
      false,
    );
    expect(changeRoleSchema.safeParse({ userId: "1", role: "admin" }).success).toBe(
      false,
    );
  });

  it("accepts open-link invitations and normalizes emails", () => {
    expect(invitationSchema.parse({ email: "  ", role: "member" }).email).toBeNull();
    expect(
      invitationSchema.parse({ email: " A@Example.TEST ", role: "admin" }).email,
    ).toBe("a@example.test");
    expect(invitationSchema.safeParse({ email: "nope", role: "member" }).success).toBe(
      false,
    );
  });

  it("accepts only token-shaped invitation links", () => {
    expect(invitationTokenSchema.safeParse("A".repeat(43)).success).toBe(true);
    expect(invitationTokenSchema.safeParse("a-b_c".repeat(9)).success).toBe(true);
    for (const bad of [
      "short",
      "A".repeat(65),
      `${"A".repeat(42)}/`,
      `${"A".repeat(42)}=`,
    ]) {
      expect(invitationTokenSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("contribution schema", () => {
  const base = {
    poolAccountId: id(),
    amount: "1,500.50",
    date: "2026-01-15",
    description: "",
    sourceAccountId: "",
    contributorId: "",
    idempotencyKey: id(),
  };

  it("parses exact paise and optional source and contributor", () => {
    const r = contributionSchema.parse(base);
    expect(r.amount).toBe(150_050n);
    expect(r.sourceAccountId).toBeNull();
    expect(r.contributorId).toBeNull();
    expect(r.description).toBeNull();
  });

  it("rejects zero, negative and fractional-paise amounts and bad ids", () => {
    for (const amount of ["0", "-1", "1.005", "abc"]) {
      expect(contributionSchema.safeParse({ ...base, amount }).success).toBe(false);
    }
    expect(contributionSchema.safeParse({ ...base, poolAccountId: "x" }).success).toBe(
      false,
    );
    expect(contributionSchema.safeParse({ ...base, sourceAccountId: "x" }).success).toBe(
      false,
    );
  });
});

describe("database error messages", () => {
  it("passes through allowlisted messages only", () => {
    expect(friendlyWorkspaceError("this workspace is closed")).toMatch(/closed/);
    expect(
      friendlyWorkspaceError(
        "only the contributor can reverse a contribution from their personal account",
      ),
    ).toMatch(/Only the contributor/);
    expect(friendlyWorkspaceError('relation "public.secret" does not exist')).toBeNull();
    expect(
      friendlyWorkspaceError("duplicate key value violates unique constraint"),
    ).toBeNull();
  });
});
