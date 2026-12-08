import "server-only";

import { notFound } from "next/navigation";
import { z } from "zod";

import type {
  WorkspaceCapability,
  WorkspaceRole,
  WorkspaceType,
} from "@/lib/permissions/roles";
import { createClient } from "@/lib/supabase/server";

import { checkWorkspaceMembership, requireWorkspaceMembership } from "./authorization";
import { getPersonalWorkspace } from "./queries";

/**
 * The workspace a page or action works in, with the URL prefix of its
 * screens. Personal screens live at the top level (/accounts, /transactions);
 * a Duo or Group's live under /spaces/<id>. Membership is always verified
 * before a scope is returned: a browser-supplied id is never trusted.
 */
export interface WorkspaceScope {
  id: string;
  type: WorkspaceType;
  name: string;
  role: WorkspaceRole;
  closed: boolean;
  /** "" for Personal, "/spaces/<id>" for shared workspaces. */
  base: string;
}

export function scopeBase(type: WorkspaceType, id: string): string {
  return type === "personal" ? "" : `/spaces/${id}`;
}

/** Path of a screen inside the scope, e.g. scopePath(s, "/accounts"). */
export function scopePath(
  scope: Pick<WorkspaceScope, "base">,
  path: `/${string}`,
): string {
  return `${scope.base}${path}`;
}

/** Where a scope's dashboard is. */
export function scopeHome(scope: Pick<WorkspaceScope, "type" | "id">): string {
  return scope.type === "personal" ? "/personal" : `/spaces/${scope.id}`;
}

async function workspaceDetails(id: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workspaces")
    .select("name, status")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("Failed to load workspace");
  return data;
}

/**
 * Page helper. With no id: the caller's Personal workspace. With an id: that
 * Duo or Group, or the 404 page for non-members and Personal ids (Personal
 * screens are only reachable at their own routes).
 */
export async function loadScope(
  workspaceId?: string,
  capability: WorkspaceCapability = "workspace.view",
): Promise<WorkspaceScope> {
  if (workspaceId !== undefined && !z.uuid().safeParse(workspaceId).success) notFound();
  const id = workspaceId ?? (await getPersonalWorkspace()).id;
  const membership = await requireWorkspaceMembership(id, capability);
  if (workspaceId !== undefined && membership.workspaceType === "personal") notFound();
  const details = await workspaceDetails(membership.workspaceId);
  if (!details) notFound();
  return {
    id: membership.workspaceId,
    type: membership.workspaceType,
    name: details.name,
    role: membership.role,
    closed: details.status === "closed",
    base: scopeBase(membership.workspaceType, membership.workspaceId),
  };
}

/** Owners and admins set up accounts, payment methods and categories. */
export function canManageSetup(scope: Pick<WorkspaceScope, "role" | "closed">): boolean {
  return !scope.closed && scope.role !== "member";
}

/** Any active member records entries, unless the space is closed. */
export function canRecord(scope: Pick<WorkspaceScope, "closed">): boolean {
  return !scope.closed;
}

/**
 * Action helper. Reads the optional `workspaceId` form field (absent means
 * Personal) and re-checks membership and capability for the caller.
 * Returns null when the caller may not act there.
 */
export async function scopeForAction(
  formData: FormData,
  capability: WorkspaceCapability,
): Promise<WorkspaceScope | null> {
  const raw = formData.get("workspaceId");
  const id =
    typeof raw === "string" && raw !== "" ? raw : (await getPersonalWorkspace()).id;
  const check = await checkWorkspaceMembership(id, capability);
  if (!check.ok) return null;
  const { membership } = check;
  return {
    id: membership.workspaceId,
    type: membership.workspaceType,
    name: "",
    role: membership.role,
    closed: false,
    base: scopeBase(membership.workspaceType, membership.workspaceId),
  };
}
