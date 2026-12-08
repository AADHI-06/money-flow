import type { Metadata } from "next";
import { Suspense } from "react";

import { ScopedRoute, ScreenSkeleton } from "@/components/screens/scoped";
import { MembersScreen } from "@/components/screens/space-screens";

export const metadata: Metadata = { title: "Members" };

export default function Page({ params }: PageProps<"/spaces/[workspaceId]/members">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <ScopedRoute params={params} render={(scope) => <MembersScreen scope={scope} />} />
    </Suspense>
  );
}
