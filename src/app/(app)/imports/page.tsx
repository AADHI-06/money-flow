import type { Metadata } from "next";
import { Suspense } from "react";

import { ImportsScreen } from "@/components/screens/import-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "Imports" };

export default function Page({ searchParams }: PageProps<"/imports">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        render={async (scope) => (
          <ImportsScreen scope={scope} flags={await searchParams} />
        )}
      />
    </Suspense>
  );
}
