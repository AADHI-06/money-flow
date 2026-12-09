import type { Metadata } from "next";
import { Suspense } from "react";

import { NewBudgetScreen } from "@/components/screens/budget-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "New budget" };

export default function Page({ params }: PageProps<"/spaces/[workspaceId]/budgets/new">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        capability="workspace.update_settings"
        render={(scope) => <NewBudgetScreen scope={scope} />}
      />
    </Suspense>
  );
}
