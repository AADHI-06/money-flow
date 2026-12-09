import type { Metadata } from "next";
import { Suspense } from "react";

import { NewHoldingScreen } from "@/components/screens/investment-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "New holding" };

export default function Page({
  params,
}: PageProps<"/spaces/[workspaceId]/investments/new">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        capability="workspace.update_settings"
        params={params}
        render={(scope) => <NewHoldingScreen scope={scope} />}
      />
    </Suspense>
  );
}
