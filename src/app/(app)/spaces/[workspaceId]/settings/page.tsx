import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { SettingsScreen } from "@/components/screens/space-screens";

export const metadata: Metadata = { title: "Space settings" };

export default function Page({
  params,
  searchParams,
}: PageProps<"/spaces/[workspaceId]/settings">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={async (scope) => (
          <SettingsScreen scope={scope} flags={await searchParams} />
        )}
      />
    </Suspense>
  );
}
