import { ChevronsUpDown } from "lucide-react";

import { WORKSPACE_CONTEXT_LABELS } from "@/config/navigation";
import { getPersonalWorkspace, listMyWorkspaces } from "@/modules/workspaces/queries";

/**
 * Current workspace context (docs/UI_UX_GUIDELINES.md §3). Switching between
 * workspaces arrives with shared spaces in Phase 4; until then the Personal
 * workspace is shown and the control is disabled.
 *
 * Reads the session, so it must be rendered inside <Suspense>.
 */
export async function WorkspaceIndicator() {
  const [personal, workspaces] = await Promise.all([
    getPersonalWorkspace(),
    listMyWorkspaces(),
  ]);
  const count = workspaces.length;

  return (
    <button
      type="button"
      disabled
      title="Switching between workspaces arrives with shared spaces."
      className="flex w-full items-center gap-3 rounded-lg border bg-background px-3 py-2 text-left text-sm disabled:cursor-not-allowed"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-xs text-muted-foreground">
          {WORKSPACE_CONTEXT_LABELS[personal.type]} workspace
        </span>
        <span className="truncate font-medium">{personal.name}</span>
      </span>
      <span className="sr-only">
        {count === 1 ? "1 workspace available" : `${count} workspaces available`}
      </span>
      <ChevronsUpDown className="size-4 text-muted-foreground" aria-hidden />
    </button>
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
