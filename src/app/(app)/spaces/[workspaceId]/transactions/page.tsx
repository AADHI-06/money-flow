import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { TransactionsScreen } from "@/components/screens/transactions-screens";

export const metadata: Metadata = { title: "Shared transactions" };

export default function Page({
  params,
  searchParams,
}: PageProps<"/spaces/[workspaceId]/transactions">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={async (scope) => (
          <TransactionsScreen scope={scope} searchParams={await searchParams} />
        )}
      />
    </Suspense>
  );
}
