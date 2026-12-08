import { Suspense } from "react";

import { Brand } from "./brand";
import { NavList } from "./nav-list";
import { WorkspaceIndicator, WorkspaceIndicatorSkeleton } from "./workspace-indicator";

/** Persistent desktop sidebar (lg and up). */
export function AppSidebar() {
  return (
    <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground lg:flex">
      <div className="flex h-14 items-center px-5">
        <Brand />
      </div>
      <div className="px-3 pb-4">
        <Suspense fallback={<WorkspaceIndicatorSkeleton />}>
          <WorkspaceIndicator />
        </Suspense>
      </div>
      <div className="flex-1 overflow-y-auto px-3 pb-6">
        <NavList />
      </div>
    </aside>
  );
}
