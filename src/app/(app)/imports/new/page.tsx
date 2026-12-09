import type { Metadata } from "next";
import { Suspense } from "react";

import { NewImportScreen } from "@/components/screens/import-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "Import a statement" };

export default function Page({ searchParams }: PageProps<"/imports/new">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        render={async (scope) => (
          <NewImportScreen scope={scope} flags={await searchParams} />
        )}
      />
    </Suspense>
  );
}
