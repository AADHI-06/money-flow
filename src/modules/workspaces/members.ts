import "server-only";

import { cache } from "react";

import type { WorkspaceRole } from "@/lib/permissions/roles";
import { paiseFromDb, type Paise } from "@/lib/money/paise";
import { createClient } from "@/lib/supabase/server";

export interface MemberView {
  userId: string;
  displayName: string;
  role: WorkspaceRole;
  status: "active" | "removed";
  joinedAt: string;
}

/**
 * Co-members of a shared workspace: names and roles only, never emails
 * (workspace_member_directory checks membership in the database). Includes
 * former members so history keeps its attribution.
 */
export const getMemberDirectory = cache(
  async (workspaceId: string): Promise<MemberView[]> => {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("workspace_member_directory", {
      p_workspace_id: workspaceId,
    });
    if (error) throw new Error("Failed to load members");
    return data.map((m) => ({
      userId: m.user_id,
      displayName: m.display_name,
      role: m.role,
      status: m.status,
      joinedAt: m.joined_at,
    }));
  },
);

export interface InvitationView {
  id: string;
  email: string | null;
  role: WorkspaceRole;
  createdAt: string;
  expiresAt: string;
  state: "pending" | "expired" | "accepted" | "declined" | "revoked";
}

/**
 * Invitations of a workspace. RLS shows them to owners and admins only; the
 * token hash is never selected (and is not granted to API roles).
 */
export async function listInvitations(workspaceId: string): Promise<InvitationView[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("invitations")
    .select(
      "id, email, role, created_at, expires_at, accepted_at, declined_at, revoked_at",
    )
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error("Failed to load invitations");
  const now = Date.now();
  return data.map((i) => ({
    id: i.id,
    email: i.email,
    role: i.role,
    createdAt: i.created_at,
    expiresAt: i.expires_at,
    state: i.revoked_at
      ? "revoked"
      : i.accepted_at
        ? "accepted"
        : i.declined_at
          ? "declined"
          : Date.parse(i.expires_at) <= now
            ? "expired"
            : "pending",
  }));
}

export interface ContributionTotal {
  memberId: string;
  contributedPaise: Paise;
}

/** Net contributions per member (reversals cancel out), optionally by date. */
export async function contributionsByMember(
  workspaceId: string,
  range: { from?: string; to?: string } = {},
): Promise<ContributionTotal[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("contributions_by_member", {
    p_workspace_id: workspaceId,
    ...(range.from ? { p_from: range.from } : {}),
    ...(range.to ? { p_to: range.to } : {}),
  });
  if (error) throw new Error("Failed to load contributions");
  return data.map((r) => ({
    memberId: r.member_id,
    contributedPaise: paiseFromDb(r.contributed_paise),
  }));
}
