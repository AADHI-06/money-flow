import type { Metadata } from "next";
import { Suspense } from "react";

import { NewAccountScreen } from "@/components/screens/accounts-screens";
import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";

export const metadata: Metadata = { title: "Add account" };

export default function NewAccountPage() {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        capability="workspace.update_settings"
        render={(scope) => <NewAccountScreen scope={scope} />}
      />
    </Suspense>
  );
}
