import type { Metadata } from "next";
import { Suspense } from "react";

import { RoutePlaceholder } from "@/components/common/route-placeholder";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getRoute, WORKSPACE_CONTEXT_LABELS } from "@/config/navigation";
import { formatPaise } from "@/lib/money/paise";
import { getBalanceSummary } from "@/modules/accounts/queries";
import { requireWorkspaceMembership } from "@/modules/workspaces/authorization";
import { getPersonalWorkspace } from "@/modules/workspaces/queries";

const route = getRoute("/overview");

export const metadata: Metadata = { title: route.label, description: route.description };

/**
 * Each workspace type gets its own labelled section. Totals are never summed
 * across workspaces, and shared balances are never shown as personal cash
 * (docs/FINANCIAL_RULES.md §2 "Combined overview").
 */
const SHARED_SECTIONS = [
  {
    context: "duo",
    description: "Pooled balances and amounts owed in your two-person spaces.",
  },
  {
    context: "group",
    description: "Pooled balances and amounts owed in your group spaces.",
  },
] as const;

export default function OverviewPage() {
  return (
    <RoutePlaceholder route={route}>
      <section aria-label="Workspace summaries" className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>{WORKSPACE_CONTEXT_LABELS.personal}</CardTitle>
            <CardDescription>Your private accounts only.</CardDescription>
            <Suspense
              fallback={<p className="pt-2 text-xs text-muted-foreground">Loading…</p>}
            >
              <PersonalFigures />
            </Suspense>
          </CardHeader>
        </Card>
        {SHARED_SECTIONS.map(({ context, description }) => (
          <Card key={context}>
            <CardHeader>
              <CardTitle>{WORKSPACE_CONTEXT_LABELS[context]}</CardTitle>
              <CardDescription>{description}</CardDescription>
              <p className="pt-2 text-xs text-muted-foreground">No shared spaces yet.</p>
            </CardHeader>
          </Card>
        ))}
      </section>
    </RoutePlaceholder>
  );
}

async function PersonalFigures() {
  const personal = await getPersonalWorkspace();
  const membership = await requireWorkspaceMembership(personal.id);
  const { summary, accountCount } = await getBalanceSummary(membership.workspaceId);

  if (accountCount === 0) {
    return <p className="pt-2 text-xs text-muted-foreground">No accounts yet.</p>;
  }
  return (
    <dl className="grid grid-cols-2 gap-2 pt-2 text-sm">
      <div>
        <dt className="text-xs text-muted-foreground">Available balance</dt>
        <dd className="font-mono tabular-nums">
          {formatPaise(summary.availableBalance)}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Net worth</dt>
        <dd className="font-mono tabular-nums">{formatPaise(summary.netWorth)}</dd>
      </div>
    </dl>
  );
}
