import { describe, expect, it } from "vitest";

import {
  assignableRoles,
  can,
  hasAtLeastRole,
  isWorkspaceRole,
  WORKSPACE_ROLES,
} from "@/lib/permissions/roles";

describe("role hierarchy", () => {
  it("orders owner > admin > member", () => {
    expect(hasAtLeastRole("owner", "admin")).toBe(true);
    expect(hasAtLeastRole("admin", "member")).toBe(true);
    expect(hasAtLeastRole("member", "admin")).toBe(false);
    expect(hasAtLeastRole("admin", "owner")).toBe(false);
  });

  it("recognizes only valid role strings", () => {
    for (const role of WORKSPACE_ROLES) expect(isWorkspaceRole(role)).toBe(true);
    expect(isWorkspaceRole("superadmin")).toBe(false);
    expect(isWorkspaceRole(undefined)).toBe(false);
  });
});

describe("capabilities", () => {
  it("every member can view a workspace", () => {
    for (const role of WORKSPACE_ROLES) {
      expect(can(role, "workspace.view", "group")).toBe(true);
    }
  });

  it("only owners can close or transfer a shared workspace", () => {
    expect(can("owner", "workspace.close", "group")).toBe(true);
    expect(can("admin", "workspace.close", "group")).toBe(false);
    expect(can("owner", "workspace.transfer_ownership", "duo")).toBe(true);
    expect(can("admin", "workspace.transfer_ownership", "duo")).toBe(false);
  });

  it("admins manage members; members cannot", () => {
    expect(can("admin", "members.remove", "group")).toBe(true);
    expect(can("admin", "members.invite", "group")).toBe(true);
    expect(can("member", "members.remove", "group")).toBe(false);
    expect(can("member", "members.change_role", "group")).toBe(false);
  });

  it("member management never applies to a Personal workspace", () => {
    expect(can("owner", "members.invite", "personal")).toBe(false);
    expect(can("owner", "workspace.transfer_ownership", "personal")).toBe(false);
    expect(can("owner", "workspace.view", "personal")).toBe(true);
  });
});

describe("assignable roles (no privilege escalation)", () => {
  it("nobody can assign owner", () => {
    for (const role of WORKSPACE_ROLES) {
      expect(assignableRoles(role)).not.toContain("owner");
    }
  });

  it("admins can only assign roles below their own", () => {
    expect(assignableRoles("admin")).toEqual(["member"]);
    expect(assignableRoles("member")).toEqual([]);
  });
});
