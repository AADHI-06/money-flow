import type { Metadata } from "next";
import { Suspense } from "react";

import { NewBudgetScreen } from "@/components/screens/budget-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "New budget" };

export default function Page() {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        capability="workspace.update_settings"
        render={(scope) => <NewBudgetScreen scope={scope} />}
      />
    </Suspense>
  );
}
