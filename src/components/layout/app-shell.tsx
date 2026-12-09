import type { ReactNode } from "react";

import { AppHeader } from "./app-header";
import { AppSidebar } from "./app-sidebar";
import { BottomNav } from "./bottom-nav";
import { IosInstallHint } from "./ios-install-hint";

/**
 * Responsive application frame:
 * - lg+: persistent sidebar
 * - md–lg: header with slide-out navigation
 * - <md: header with slide-out navigation + bottom navigation
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:ring-3 focus:ring-ring/50"
      >
        Skip to content
      </a>
      <AppSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader />
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-[calc(6rem+env(safe-area-inset-bottom))] outline-none md:pb-10 lg:px-8 lg:pt-8"
        >
          <IosInstallHint />
          {children}
        </main>
      </div>
      <BottomNav />
    </div>
  );
}
