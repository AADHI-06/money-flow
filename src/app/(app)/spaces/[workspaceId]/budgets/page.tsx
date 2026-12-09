import type { Metadata } from "next";
import { Suspense } from "react";

import { BudgetsScreen } from "@/components/screens/budget-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "Budgets" };

export default function Page({
  params,
  searchParams,
}: PageProps<"/spaces/[workspaceId]/budgets">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={async (scope) => (
          <BudgetsScreen scope={scope} flags={await searchParams} />
        )}
      />
    </Suspense>
  );
}
