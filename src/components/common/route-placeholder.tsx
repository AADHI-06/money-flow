import type { ReactNode } from "react";

import { PageHeader } from "@/components/layout/page-header";
import type { AppRoute } from "@/config/navigation";

import { PlaceholderPanel } from "./placeholder-panel";

/** Standard placeholder page for a navigation route defined in `config/navigation`. */
export function RoutePlaceholder({
  route,
  children,
}: {
  route: AppRoute;
  children?: ReactNode;
}) {
  return (
    <>
      <PageHeader
        title={route.label}
        description={route.description}
        context={route.context}
      />
      <div className="flex flex-col gap-6">
        {children}
        <PlaceholderPanel phase={route.plannedPhase} />
      </div>
    </>
  );
}
