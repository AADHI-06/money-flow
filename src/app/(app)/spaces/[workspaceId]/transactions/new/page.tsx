import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { NewTransactionScreen } from "@/components/screens/transactions-screens";

export const metadata: Metadata = { title: "Add transaction" };

export default function Page({
  params,
  searchParams,
}: PageProps<"/spaces/[workspaceId]/transactions/new">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={async (scope) => (
          <NewTransactionScreen scope={scope} requestedType={(await searchParams).type} />
        )}
      />
    </Suspense>
  );
}
