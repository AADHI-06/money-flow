import "server-only";

import { cache } from "react";

import type { WorkspaceRole, WorkspaceType } from "@/lib/permissions/roles";
import { createClient } from "@/lib/supabase/server";
import { requireUser } from "@/modules/auth/session";

export interface WorkspaceSummary {
  id: string;
  type: WorkspaceType;
  name: string;
  role: WorkspaceRole;
}

/**
 * Workspaces the signed-in user is an active member of. Runs as the user, so
 * RLS limits the result; the explicit user filter keeps the join to the
 * caller's own membership rows.
 */
export const listMyWorkspaces = cache(async (): Promise<WorkspaceSummary[]> => {
  const user = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workspace_members")
    .select("role, workspaces!inner(id, type, name, status)")
    .eq("user_id", user.id)
    .eq("status", "active");

  if (error) throw new Error("Failed to load workspaces");

  return data
    .filter((row) => row.workspaces.status === "active")
    .map((row) => ({
      id: row.workspaces.id,
      type: row.workspaces.type,
      name: row.workspaces.name,
      role: row.role,
    }));
});

/**
 * The user's Personal workspace, provisioning it idempotently if the signup
 * trigger did not (e.g. users created before the migration).
 */
export const getPersonalWorkspace = cache(async (): Promise<WorkspaceSummary> => {
  const existing = (await listMyWorkspaces()).find((w) => w.type === "personal");
  if (existing) return existing;

  const supabase = await createClient();
  const { data: id, error } = await supabase.rpc("ensure_personal_workspace");
  if (error || !id) throw new Error("Failed to provision Personal workspace");
  return { id, type: "personal", name: "Personal", role: "owner" };
});
