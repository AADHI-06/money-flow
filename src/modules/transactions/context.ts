import "server-only";

import { todayInTimeZone } from "@/lib/dates/today";
import { listAccounts, listInstruments } from "@/modules/accounts/queries";
import { getMyProfile } from "@/modules/auth/profile-queries";
import { requireWorkspaceMembership } from "@/modules/workspaces/authorization";
import { getPersonalWorkspace } from "@/modules/workspaces/queries";

import { listCategories } from "./queries";

/**
 * Everything the Personal transaction screens need, with membership verified
 * first (non-members get the 404 page). Workspace switching arrives in
 * Phase 4; until then this resolves the caller's Personal workspace.
 */
export async function loadPersonalLedgerContext() {
  const personal = await getPersonalWorkspace();
  const membership = await requireWorkspaceMembership(personal.id);
  const workspaceId = membership.workspaceId;
  const [accounts, instruments, categories, profile] = await Promise.all([
    listAccounts(workspaceId),
    listInstruments(workspaceId),
    listCategories(workspaceId),
    getMyProfile(),
  ]);
  return {
    workspaceId,
    role: membership.role,
    accounts,
    activeAccounts: accounts
      .filter((a) => a.status === "active")
      .map((a) => ({ id: a.id, name: a.name, type: a.type })),
    instruments,
    categories,
    activeCategories: categories
      .filter((c) => c.status === "active")
      .map((c) => ({ id: c.id, name: c.name, kind: c.kind, parentId: c.parentId })),
    accountNames: new Map(accounts.map((a) => [a.id, a.name])),
    categoryNames: new Map(categories.map((c) => [c.id, c.name])),
    today: todayInTimeZone(profile.timezone),
  };
}
