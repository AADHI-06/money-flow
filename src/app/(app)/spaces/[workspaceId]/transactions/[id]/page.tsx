import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { TransactionDetailScreen } from "@/components/screens/transaction-detail-screen";

export const metadata: Metadata = { title: "Transaction" };

export default function Page({
  params,
  searchParams,
}: PageProps<"/spaces/[workspaceId]/transactions/[id]">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={async (scope) => (
          <TransactionDetailScreen
            scope={scope}
            id={(await params).id}
            flags={await searchParams}
          />
        )}
      />
    </Suspense>
  );
}
