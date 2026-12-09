import type { Metadata } from "next";
import { Suspense } from "react";

import { AnalyticsScreen } from "@/components/screens/analytics-screen";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "Analytics" };

export default function Page({
  params,
  searchParams,
}: PageProps<"/spaces/[workspaceId]/analytics">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={async (scope) => (
          <AnalyticsScreen scope={scope} flags={await searchParams} />
        )}
      />
    </Suspense>
  );
}
