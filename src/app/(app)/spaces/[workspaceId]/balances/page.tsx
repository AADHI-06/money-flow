import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { BalancesScreen } from "@/components/screens/split-screens";

export const metadata: Metadata = { title: "Balances" };

export default function Page({
  params,
  searchParams,
}: PageProps<"/spaces/[workspaceId]/balances">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={async (scope) => (
          <BalancesScreen scope={scope} flags={await searchParams} />
        )}
      />
    </Suspense>
  );
}
