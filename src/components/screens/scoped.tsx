import { Lock } from "lucide-react";
import type { ReactNode } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { RealtimeRefresher } from "@/components/workspaces/realtime-refresher";
import { ScopeProvider } from "@/components/workspaces/scope-context";
import type { WorkspaceCapability } from "@/lib/permissions/roles";
import { loadScope, type WorkspaceScope } from "@/modules/workspaces/scope";

import { SpaceNav } from "./space-nav";

/**
 * Resolves the scope of a route (Personal when there are no params, else the
 * Duo or Group in the URL, with membership verified) and renders the screen
 * inside the scope's client context. Must sit inside <Suspense>.
 */
export async function ScopedRoute({
  params,
  capability,
  render,
}: {
  params?: Promise<{ workspaceId: string }>;
  capability?: WorkspaceCapability;
  render: (scope: WorkspaceScope) => ReactNode | Promise<ReactNode>;
}) {
  const workspaceId = params ? (await params).workspaceId : undefined;
  const scope = await loadScope(workspaceId, capability);
  return (
    <ScopeProvider
      workspaceId={scope.type === "personal" ? null : scope.id}
      base={scope.base}
    >
      {scope.type === "personal" ? null : <RealtimeRefresher workspaceId={scope.id} />}
      {await render(scope)}
    </ScopeProvider>
  );
}

/** Page header labelled with the workspace it belongs to. */
export function ScopedHeader({
  scope,
  title,
  description,
  actions,
}: {
  scope: WorkspaceScope;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <>
      <PageHeader
        title={title}
        description={description}
        context={scope.type}
        contextDetail={scope.type === "personal" ? undefined : scope.name}
        actions={scope.closed ? undefined : actions}
      />
      {scope.type === "personal" ? null : <SpaceNav scope={scope} />}
      {scope.closed ? (
        <Alert className="mb-6">
          <Lock aria-hidden />
          <AlertDescription>
            This space is closed. Its history stays readable, but nothing new can be
            recorded.
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}

export function ScreenSkeleton({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex flex-col gap-6" role="status" aria-label={label}>
      <Skeleton className="h-16" />
      <Skeleton className="h-28" />
      <Skeleton className="h-72" />
    </div>
  );
}
