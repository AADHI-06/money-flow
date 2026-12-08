import type { Metadata } from "next";
import { Suspense } from "react";

import { ScreenSkeleton } from "@/components/screens/scoped";
import { SpacesListScreen } from "@/components/screens/space-screens";
import { getRoute } from "@/config/navigation";

const route = getRoute("/duo");

export const metadata: Metadata = { title: route.label, description: route.description };

export default function DuoSpacesPage({ searchParams }: PageProps<"/duo">) {
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <Spaces searchParams={searchParams} />
    </Suspense>
  );
}

async function Spaces({ searchParams }: Pick<PageProps<"/duo">, "searchParams">) {
  return <SpacesListScreen type="duo" flags={await searchParams} />;
}
