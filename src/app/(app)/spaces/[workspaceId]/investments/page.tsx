import type { Metadata } from "next";
import { Suspense } from "react";

import { InvestmentsScreen } from "@/components/screens/investment-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "Investments" };

export default function Page({
  params,
  searchParams,
}: PageProps<"/spaces/[workspaceId]/investments">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={async (scope) => (
          <InvestmentsScreen scope={scope} flags={await searchParams} />
        )}
      />
    </Suspense>
  );
}
