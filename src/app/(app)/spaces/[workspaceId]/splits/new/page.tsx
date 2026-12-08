import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { SplitExpenseScreen } from "@/components/screens/split-screens";

export const metadata: Metadata = { title: "Split an expense" };

export default function Page({ params }: PageProps<"/spaces/[workspaceId]/splits/new">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={(scope) => <SplitExpenseScreen scope={scope} />}
      />
    </Suspense>
  );
}
