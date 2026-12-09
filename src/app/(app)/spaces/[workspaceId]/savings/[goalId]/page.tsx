import type { Metadata } from "next";
import { Suspense } from "react";

import { GoalScreen } from "@/components/screens/savings-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "Savings goal" };

export default function Page({
  params,
  searchParams,
}: PageProps<"/spaces/[workspaceId]/savings/[goalId]">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={async (scope) => (
          <GoalScreen
            scope={scope}
            goalId={(await params).goalId}
            flags={await searchParams}
          />
        )}
      />
    </Suspense>
  );
}
