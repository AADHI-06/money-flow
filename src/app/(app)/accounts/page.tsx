import type { Metadata } from "next";
import { Suspense } from "react";

import { AccountsScreen } from "@/components/screens/accounts-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { getRoute } from "@/config/navigation";

const route = getRoute("/accounts");

export const metadata: Metadata = { title: route.label, description: route.description };

export default function AccountsPage() {
  return (
    <Suspense fallback={<ScreenSkeleton label="Loading accounts" />}>
      <ScopedRoute render={(scope) => <AccountsScreen scope={scope} />} />
    </Suspense>
  );
}
