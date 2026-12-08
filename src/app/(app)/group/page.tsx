import type { Metadata } from "next";

import { RoutePlaceholder } from "@/components/common/route-placeholder";
import { getRoute } from "@/config/navigation";

const route = getRoute("/group");

export const metadata: Metadata = { title: route.label, description: route.description };

export default function GroupDashboardPage() {
  return <RoutePlaceholder route={route} />;
}
