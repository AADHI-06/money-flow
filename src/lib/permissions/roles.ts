/**
 * Workspace role model (CLAUDE.md §5, docs/PRD.md §4.5).
 *
 * Pure and framework-free so it can be unit tested and shared by server code.
 * UI may use it to hide controls, but authorization is always enforced on the
 * server and by PostgreSQL RLS / trusted database functions.
 */
export const WORKSPACE_ROLES = ["owner", "admin", "member"] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const WORKSPACE_TYPES = ["personal", "duo", "group"] as const;
export type WorkspaceType = (typeof WORKSPACE_TYPES)[number];

const ROLE_RANK: Record<WorkspaceRole, number> = { member: 1, admin: 2, owner: 3 };

export function isWorkspaceRole(value: unknown): value is WorkspaceRole {
  return (
    typeof value === "string" && (WORKSPACE_ROLES as readonly string[]).includes(value)
  );
}

/** True when `role` is `minimum` or higher in the hierarchy. */
export function hasAtLeastRole(role: WorkspaceRole, minimum: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

/**
 * Workspace-level capabilities. Financial operation permissions arrive with
 * their modules; each must be enforced again inside the database.
 */
export type WorkspaceCapability =
  | "workspace.view"
  | "workspace.update_settings"
  | "workspace.close"
  | "workspace.transfer_ownership"
  | "members.invite"
  | "members.change_role"
  | "members.remove";

const CAPABILITY_MIN_ROLE: Record<WorkspaceCapability, WorkspaceRole> = {
  "workspace.view": "member",
  "workspace.update_settings": "admin",
  "workspace.close": "owner",
  "workspace.transfer_ownership": "owner",
  "members.invite": "admin",
  "members.change_role": "admin",
  "members.remove": "admin",
};

/** Capabilities that make no sense in a single-member Personal workspace. */
const SHARED_ONLY: ReadonlySet<WorkspaceCapability> = new Set([
  "workspace.transfer_ownership",
  "members.invite",
  "members.change_role",
  "members.remove",
]);

export function can(
  role: WorkspaceRole,
  capability: WorkspaceCapability,
  workspaceType: WorkspaceType,
): boolean {
  if (workspaceType === "personal" && SHARED_ONLY.has(capability)) return false;
  return hasAtLeastRole(role, CAPABILITY_MIN_ROLE[capability]);
}

/**
 * Roles an actor may assign to others. Prevents privilege escalation:
 * nobody can grant owner (ownership moves only via transfer), and admins
 * may assign only roles below their own.
 */
export function assignableRoles(actorRole: WorkspaceRole): WorkspaceRole[] {
  switch (actorRole) {
    case "owner":
      return ["admin", "member"];
    case "admin":
      return ["member"];
    case "member":
      return [];
  }
}
