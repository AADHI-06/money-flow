import type { Metadata } from "next";
import { Suspense } from "react";

import { SavingsScreen } from "@/components/screens/savings-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "Savings goals" };

export default function Page({
  params,
  searchParams,
}: PageProps<"/spaces/[workspaceId]/savings">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={async (scope) => (
          <SavingsScreen scope={scope} flags={await searchParams} />
        )}
      />
    </Suspense>
  );
}
