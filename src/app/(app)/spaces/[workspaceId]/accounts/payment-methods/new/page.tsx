import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { NewPaymentMethodScreen } from "@/components/screens/accounts-screens";

export const metadata: Metadata = { title: "Link payment method" };

export default function Page({
  params,
  searchParams,
}: PageProps<"/spaces/[workspaceId]/accounts/payment-methods/new">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        capability="workspace.update_settings"
        render={async (scope) => (
          <NewPaymentMethodScreen
            scope={scope}
            requestedAccount={(await searchParams).account}
          />
        )}
      />
    </Suspense>
  );
}
