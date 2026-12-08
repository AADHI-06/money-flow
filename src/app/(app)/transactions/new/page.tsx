import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { NewTransactionScreen } from "@/components/screens/transactions-screens";

export const metadata: Metadata = { title: "Add transaction" };

export default function NewTransactionPage({
  searchParams,
}: PageProps<"/transactions/new">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        render={async (scope) => (
          <NewTransactionScreen scope={scope} requestedType={(await searchParams).type} />
        )}
      />
    </Suspense>
  );
}
