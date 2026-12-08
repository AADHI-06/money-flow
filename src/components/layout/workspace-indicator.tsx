import { getPersonalWorkspace, listMyWorkspaces } from "@/modules/workspaces/queries";

import { WorkspaceSwitcher } from "./workspace-switcher";

/**
 * Current workspace and switcher (docs/UI_UX_GUIDELINES.md §3). Loads the
 * caller's memberships on the server (RLS-limited) and hands names and ids
 * only to the client switcher.
 *
 * Reads the session, so it must be rendered inside <Suspense>.
 */
export async function WorkspaceIndicator() {
  // getPersonalWorkspace provisions the Personal workspace if it is missing.
  const [personal, listed] = await Promise.all([
    getPersonalWorkspace(),
    listMyWorkspaces(),
  ]);
  const workspaces = listed.some((w) => w.id === personal.id)
    ? listed
    : [personal, ...listed];
  return (
    <WorkspaceSwitcher
      workspaces={workspaces.map(({ id, type, name, closed }) => ({
        id,
        type,
        name,
        closed,
      }))}
    />
  );
}

export function WorkspaceIndicatorSkeleton() {
  return (
    <div
      className="h-[3.25rem] animate-pulse rounded-lg border bg-muted/50"
      aria-hidden
    />
  );
}
