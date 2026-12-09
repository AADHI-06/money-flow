import type { Metadata } from "next";
import { Suspense } from "react";

import { BudgetsScreen } from "@/components/screens/budget-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { getRoute } from "@/config/navigation";

const route = getRoute("/budgets");

export const metadata: Metadata = { title: route.label, description: route.description };

export default function Page({ searchParams }: PageProps<"/budgets">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        render={async (scope) => (
          <BudgetsScreen scope={scope} flags={await searchParams} />
        )}
      />
    </Suspense>
  );
}
