import type { Metadata } from "next";
import { Suspense } from "react";

import { ScreenSkeleton } from "@/components/screens/scoped";
import { SpacesListScreen } from "@/components/screens/space-screens";
import { getRoute } from "@/config/navigation";

const route = getRoute("/group");

export const metadata: Metadata = { title: route.label, description: route.description };

export default function GroupSpacesPage({ searchParams }: PageProps<"/group">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <Spaces searchParams={searchParams} />
    </Suspense>
  );
}

async function Spaces({ searchParams }: Pick<PageProps<"/group">, "searchParams">) {
  return <SpacesListScreen type="group" flags={await searchParams} />;
}
