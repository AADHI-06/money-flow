import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/layout/page-header";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { getRoute, WORKSPACE_CONTEXT_LABELS } from "@/config/navigation";
import { formatPaise } from "@/lib/money/paise";
import { getBalanceSummary } from "@/modules/accounts/queries";
import {
  getPersonalWorkspace,
  listMyWorkspaces,
  type WorkspaceSummary,
} from "@/modules/workspaces/queries";

const route = getRoute("/overview");

export const metadata: Metadata = { title: route.label, description: route.description };

/**
 * Each workspace gets its own labelled card. Totals are never summed across
 * workspaces, and shared balances are never shown as personal cash
 * (docs/FINANCIAL_RULES.md §2 "Combined overview"). Every figure is read as
 * the user, so RLS limits it to workspaces they belong to.
 */
export default function OverviewPage() {
  return (
    <>
      <PageHeader
        title={route.label}
        description={route.description}
        context="combined"
      />
      <Suspense fallback={<OverviewSkeleton />}>
        <Overview />
      </Suspense>
    </>
  );
}

async function Overview() {
  const [personal, workspaces] = await Promise.all([
    getPersonalWorkspace(),
    listMyWorkspaces(),
  ]);
  const sections = [
    {
      type: "duo" as const,
      description: "Pooled balances in your two-person spaces.",
      empty: "No Duo spaces yet.",
      href: "/duo",
    },
    {
      type: "group" as const,
      description: "Pooled balances in your group spaces.",
      empty: "No Group spaces yet.",
      href: "/group",
    },
  ];

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="overview-personal" className="flex flex-col gap-3">
        <h2 id="overview-personal" className="font-heading text-base font-semibold">
          {WORKSPACE_CONTEXT_LABELS.personal}
        </h2>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <WorkspaceCard
            workspace={personal}
            href="/personal"
            description="Your private accounts only."
            showNetWorth
          />
        </div>
      </section>

      {sections.map((section) => {
        const spaces = workspaces.filter((w) => w.type === section.type);
        return (
          <section
            key={section.type}
            aria-labelledby={`overview-${section.type}`}
            className="flex flex-col gap-3"
          >
            <div className="flex items-baseline justify-between gap-3">
              <h2
                id={`overview-${section.type}`}
                className="font-heading text-base font-semibold"
              >
                {WORKSPACE_CONTEXT_LABELS[section.type]}
              </h2>
              <Link
                href={section.href}
                className="text-sm text-muted-foreground underline-offset-4 hover:underline"
              >
                {spaces.length > 0 ? "Manage" : "Create one"}
              </Link>
            </div>
            <p className="text-sm text-muted-foreground">{section.description}</p>
            {spaces.length > 0 ? (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {spaces.map((w) => (
                  <WorkspaceCard
                    key={w.id}
                    workspace={w}
                    href={`/spaces/${w.id}`}
                    description={w.closed ? "Closed · read-only" : "Shared space"}
                  />
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{section.empty}</p>
            )}
          </section>
        );
      })}
    </div>
  );
}

function WorkspaceCard({
  workspace,
  href,
  description,
  showNetWorth = false,
}: {
  workspace: WorkspaceSummary;
  href: string;
  description: string;
  showNetWorth?: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <Link href={href} className="underline-offset-4 hover:underline">
            {workspace.name}
          </Link>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <Suspense fallback={<Skeleton className="h-10" />}>
          <Figures workspaceId={workspace.id} showNetWorth={showNetWorth} />
        </Suspense>
      </CardContent>
    </Card>
  );
}

async function Figures({
  workspaceId,
  showNetWorth,
}: {
  workspaceId: string;
  showNetWorth: boolean;
}) {
  const { summary, accountCount } = await getBalanceSummary(workspaceId);
  if (accountCount === 0) {
    return <p className="text-xs text-muted-foreground">No accounts yet.</p>;
  }
  return (
    <dl className="grid grid-cols-2 gap-2 text-sm">
      <div>
        <dt className="text-xs text-muted-foreground">
          {showNetWorth ? "Available balance" : "Pooled balance"}
        </dt>
        <dd className="font-mono tabular-nums">
          {formatPaise(summary.availableBalance)}
        </dd>
      </div>
      {showNetWorth ? (
        <div>
          <dt className="text-xs text-muted-foreground">Net worth</dt>
          <dd className="font-mono tabular-nums">{formatPaise(summary.netWorth)}</dd>
        </div>
      ) : null}
    </dl>
  );
}

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-label="Loading overview">
      <Skeleton className="h-32" />
      <Skeleton className="h-32" />
      <Skeleton className="h-32" />
    </div>
  );
}
