import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { ContributionScreen } from "@/components/screens/space-screens";

export const metadata: Metadata = { title: "Add contribution" };

export default function Page({
  params,
}: PageProps<"/spaces/[workspaceId]/contributions/new">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={(scope) => <ContributionScreen scope={scope} />}
      />
    </Suspense>
  );
}
