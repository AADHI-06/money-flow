import { Suspense } from "react";

import { Brand } from "./brand";
import { MobileNavSheet } from "./mobile-nav-sheet";
import { NavList } from "./nav-list";
import { ThemeToggle } from "./theme-toggle";
import { UserMenu, UserMenuSkeleton } from "./user-menu";
import { WorkspaceIndicator, WorkspaceIndicatorSkeleton } from "./workspace-indicator";

export function AppHeader() {
  return (
    <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur supports-backdrop-filter:bg-background/70 lg:px-8">
      <div className="flex items-center gap-2 lg:hidden">
        <MobileNavSheet>
          <div className="flex flex-col gap-4">
            <Suspense fallback={<WorkspaceIndicatorSkeleton />}>
              <WorkspaceIndicator />
            </Suspense>
            <NavList />
          </div>
        </MobileNavSheet>
        <Brand />
      </div>
      <div className="ml-auto flex items-center gap-1">
        <ThemeToggle />
        <Suspense fallback={<UserMenuSkeleton />}>
          <UserMenu />
        </Suspense>
      </div>
    </header>
  );
}
