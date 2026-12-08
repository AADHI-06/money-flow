import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { TransactionsScreen } from "@/components/screens/transactions-screens";
import { getRoute } from "@/config/navigation";

const route = getRoute("/transactions");

export const metadata: Metadata = { title: route.label, description: route.description };

export default function TransactionsPage({ searchParams }: PageProps<"/transactions">) {
  return (
    <Suspense fallback={<ScreenSkeleton label="Loading transactions" />}>
      <ScopedRoute
        render={async (scope) => (
          <TransactionsScreen scope={scope} searchParams={await searchParams} />
        )}
      />
    </Suspense>
  );
}
