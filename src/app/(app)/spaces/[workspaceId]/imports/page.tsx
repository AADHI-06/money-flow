import type { Metadata } from "next";
import { Suspense } from "react";

import { ImportsScreen } from "@/components/screens/import-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "Imports" };

export default function Page({
  params,
  searchParams,
}: PageProps<"/spaces/[workspaceId]/imports">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={async (scope) => (
          <ImportsScreen scope={scope} flags={await searchParams} />
        )}
      />
    </Suspense>
  );
}
