import type { Metadata } from "next";
import { Suspense } from "react";

import { EditBudgetScreen } from "@/components/screens/budget-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "Edit budget" };

export default function Page({ params }: PageProps<"/budgets/[budgetId]">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        render={async (scope) => (
          <EditBudgetScreen scope={scope} budgetId={(await params).budgetId} />
        )}
      />
    </Suspense>
  );
}
