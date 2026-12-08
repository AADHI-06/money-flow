import "server-only";

import { notFound } from "next/navigation";
import { z } from "zod";

import {
  can,
  type WorkspaceCapability,
  type WorkspaceRole,
  type WorkspaceType,
} from "@/lib/permissions/roles";
import { createClient } from "@/lib/supabase/server";
import { requireUser } from "@/modules/auth/session";

export interface WorkspaceMembership {
  workspaceId: string;
  workspaceType: WorkspaceType;
  userId: string;
  role: WorkspaceRole;
}

export type MembershipCheck =
  | { ok: true; membership: WorkspaceMembership }
  | { ok: false; reason: "not_found" | "forbidden" };

const workspaceIdSchema = z.uuid();

/**
 * Verifies that the signed-in user is an active member of `workspaceId`
 * (and, optionally, holds `capability`). Never trusts a browser-supplied ID:
 * it is validated, then checked against the caller's own membership via RLS.
 *
 * Non-members get `not_found` (not `forbidden`) so workspace existence is not
 * revealed. Database functions must re-check authorization for writes.
 */
export async function checkWorkspaceMembership(
  workspaceId: unknown,
  capability: WorkspaceCapability = "workspace.view",
): Promise<MembershipCheck> {
  const parsed = workspaceIdSchema.safeParse(workspaceId);
  if (!parsed.success) return { ok: false, reason: "not_found" };

  const user = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workspace_members")
    .select("role, workspaces!inner(id, type, status)")
    .eq("workspace_id", parsed.data)
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();

  if (error) throw new Error("Failed to verify workspace membership");
  if (!data) return { ok: false, reason: "not_found" };

  const membership: WorkspaceMembership = {
    workspaceId: data.workspaces.id,
    workspaceType: data.workspaces.type,
    userId: user.id,
    role: data.role,
  };

  if (!can(membership.role, capability, membership.workspaceType)) {
    return { ok: false, reason: "forbidden" };
  }
  return { ok: true, membership };
}

/** Page helper: renders the 404 page unless the caller has access. */
export async function requireWorkspaceMembership(
  workspaceId: unknown,
  capability: WorkspaceCapability = "workspace.view",
): Promise<WorkspaceMembership> {
  const result = await checkWorkspaceMembership(workspaceId, capability);
  if (!result.ok) notFound();
  return result.membership;
}
