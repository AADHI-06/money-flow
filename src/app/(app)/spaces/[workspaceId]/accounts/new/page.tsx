import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { NewAccountScreen } from "@/components/screens/accounts-screens";

export const metadata: Metadata = { title: "Add shared account" };

export default function Page({
  params,
}: PageProps<"/spaces/[workspaceId]/accounts/new">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        capability="workspace.update_settings"
        render={(scope) => <NewAccountScreen scope={scope} />}
      />
    </Suspense>
  );
}
