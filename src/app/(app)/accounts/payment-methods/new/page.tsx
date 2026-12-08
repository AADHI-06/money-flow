import type { Metadata } from "next";
import { Suspense } from "react";

import { NewPaymentMethodScreen } from "@/components/screens/accounts-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "Link payment method" };

export default function NewPaymentMethodPage({
  searchParams,
}: PageProps<"/accounts/payment-methods/new">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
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
