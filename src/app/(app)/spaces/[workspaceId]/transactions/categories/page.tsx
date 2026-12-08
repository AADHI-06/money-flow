import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { CategoriesScreen } from "@/components/screens/transactions-screens";

export const metadata: Metadata = { title: "Categories" };

export default function Page({
  params,
}: PageProps<"/spaces/[workspaceId]/transactions/categories">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute
        params={params}
        render={(scope) => <CategoriesScreen scope={scope} />}
      />
    </Suspense>
  );
}
