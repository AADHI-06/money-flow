import type { Metadata } from "next";
import { Suspense } from "react";

import { HoldingScreen } from "@/components/screens/investment-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "Holding" };

export default function Page({
  params,
  searchParams,
}: PageProps<"/spaces/[workspaceId]/investments/[holdingId]">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={async (scope) => (
          <HoldingScreen
            scope={scope}
            holdingId={(await params).holdingId}
            flags={await searchParams}
          />
        )}
      />
    </Suspense>
  );
}
