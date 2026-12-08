import type { Metadata } from "next";
import { Suspense } from "react";

import {
  DashboardScreen,
  DashboardSkeleton,
} from "@/components/screens/dashboard-screen";
import { ScopedRoute } from "@/components/screens/scoped";
import { getRoute } from "@/config/navigation";

const route = getRoute("/personal");

export const metadata: Metadata = { title: route.label, description: route.description };

export default function PersonalDashboardPage() {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <ScopedRoute render={(scope) => <DashboardScreen scope={scope} />} />
    </Suspense>
  );
}
