import type { Metadata } from "next";
import { Suspense } from "react";

import { ImportScreen } from "@/components/screens/import-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "Import" };

export default function Page({
  params,
  searchParams,
}: PageProps<"/spaces/[workspaceId]/imports/[importId]">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={async (scope) => (
          <ImportScreen
            scope={scope}
            importId={(await params).importId}
            flags={await searchParams}
          />
        )}
      />
    </Suspense>
  );
}
