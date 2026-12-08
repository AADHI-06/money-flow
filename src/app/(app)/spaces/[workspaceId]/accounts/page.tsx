import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { AccountsScreen } from "@/components/screens/accounts-screens";

export const metadata: Metadata = { title: "Shared accounts" };

export default function Page({ params }: PageProps<"/spaces/[workspaceId]/accounts">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute params={params} render={(scope) => <AccountsScreen scope={scope} />} />
    </Suspense>
  );
}
