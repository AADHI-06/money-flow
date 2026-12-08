import type { Metadata } from "next";

import { RoutePlaceholder } from "@/components/common/route-placeholder";
import { getRoute } from "@/config/navigation";

const route = getRoute("/duo");

export const metadata: Metadata = { title: route.label, description: route.description };

export default function DuoDashboardPage() {
  return <RoutePlaceholder route={route} />;
}
