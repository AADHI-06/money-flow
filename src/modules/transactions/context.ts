import "server-only";

import { todayInTimeZone } from "@/lib/dates/today";
import { listAccounts, listInstruments } from "@/modules/accounts/queries";
import { getMyProfile } from "@/modules/auth/profile-queries";
import type { WorkspaceScope } from "@/modules/workspaces/scope";

import { listCategories } from "./queries";

/**
 * Everything the ledger screens of one workspace need. Takes a scope from
 * loadScope(), so membership has already been verified (non-members get the
 * 404 page); RLS limits every query to that workspace again.
 */
export async function loadLedgerContext(scope: WorkspaceScope) {
  const workspaceId = scope.id;
  const [accounts, instruments, categories, profile] = await Promise.all([
    listAccounts(workspaceId),
    listInstruments(workspaceId),
    listCategories(workspaceId),
    getMyProfile(),
  ]);
  return {
    workspaceId,
    role: scope.role,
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
