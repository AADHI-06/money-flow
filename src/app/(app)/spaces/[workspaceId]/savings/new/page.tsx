import type { Metadata } from "next";
import { Suspense } from "react";

import { NewGoalScreen } from "@/components/screens/savings-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "New savings goal" };

export default function Page({ params }: PageProps<"/spaces/[workspaceId]/savings/new">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        capability="workspace.update_settings"
        render={(scope) => <NewGoalScreen scope={scope} />}
      />
    </Suspense>
  );
}
