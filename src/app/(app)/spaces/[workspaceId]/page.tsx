import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { DashboardScreen } from "@/components/screens/dashboard-screen";

export const metadata: Metadata = { title: "Shared space" };

export default function Page({ params }: PageProps<"/spaces/[workspaceId]">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={(scope) => <DashboardScreen scope={scope} />}
      />
    </Suspense>
  );
}
