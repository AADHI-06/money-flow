import { Plus } from "lucide-react";
import Link from "next/link";

import { BalanceSummaryCards } from "@/components/accounts/balance-summary-cards";
import { CashFlowChart } from "@/components/dashboard/cash-flow-chart";
import { CategoryBreakdown } from "@/components/dashboard/category-breakdown";
import { MetricSlot } from "@/components/dashboard/metric-slot";
import { TransactionList } from "@/components/transactions/transaction-list";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ProgressBar } from "@/components/budgets/progress-bar";
import { getRoute } from "@/config/navigation";
import { lastNMonths, monthEnd, monthLabel, monthStart } from "@/lib/dates/months";
import { goalBasisPoints } from "@/lib/money/budgets";
import { formatPaise, paiseToRpc } from "@/lib/money/paise";
import { summarizeBalances } from "@/modules/accounts/model";
import {
  budgetProgress,
  listBudgets,
  type ProgressLine,
} from "@/modules/budgets/queries";
import { netWorthAtMarket } from "@/modules/analytics/snapshot";
import { listGoals } from "@/modules/savings/queries";
import { requireUser } from "@/modules/auth/session";
import { memberBalances, myShareBetween } from "@/modules/splits/queries";
import { loadLedgerContext } from "@/modules/transactions/context";
import {
  cashFlowByMonth,
  recentTransactions,
  totalsByCategory,
} from "@/modules/transactions/queries";
import {
  type ContributionTotal,
  contributionsByMember,
  getMemberDirectory,
  type MemberView,
} from "@/modules/workspaces/members";
import {
  canManageSetup,
  scopePath,
  type WorkspaceScope,
} from "@/modules/workspaces/scope";

import { BudgetLine } from "./budget-screens";
import { goalText } from "./savings-screens";
import { ScopedHeader } from "./scoped";

const personalRoute = getRoute("/personal");

export async function DashboardScreen({ scope }: { scope: WorkspaceScope }) {
  const shared = scope.type !== "personal";
  const ctx = await loadLedgerContext(scope);
  const header = (
    <ScopedHeader
      scope={scope}
      title={shared ? scope.name : personalRoute.label}
      description={
        shared
          ? `${scope.type === "duo" ? "Duo" : "Group"} space. Pooled balances and shared spending; members' personal finances are never shown here.`
          : personalRoute.description
      }
      actions={
        <>
          {shared ? (
            <>
              <Link
                href={scopePath(scope, "/contributions/new")}
                className={buttonVariants({ variant: "outline", size: "lg" })}
              >
                Add contribution
              </Link>
              <Link
                href={scopePath(scope, "/splits/new")}
                className={buttonVariants({ variant: "outline", size: "lg" })}
              >
                Split an expense
              </Link>
            </>
          ) : null}
          <Link
            href={scopePath(scope, "/transactions/new")}
            className={buttonVariants({ size: "lg" })}
          >
            <Plus aria-hidden />
            Add transaction
          </Link>
        </>
      }
    />
  );
  const thisMonth = monthStart(ctx.today);
  const splitCard = shared ? (
    <SplitBalanceCard scope={scope} from={thisMonth} to={monthEnd(ctx.today)} />
  ) : null;
  if (ctx.activeAccounts.length === 0) {
    return (
      <>
        {header}
        <div className="flex flex-col gap-4">
          <BalanceSummaryCards summary={null} />
          {splitCard}
          <p className="text-sm text-muted-foreground">
            {shared
              ? "Split expenses you paid yourselves, or add a shared account for pooled money and record contributions."
              : "Add your accounts to see your available balance, net worth and cash flow."}{" "}
            {canManageSetup(scope) ? (
              <Link
                href={scopePath(scope, "/accounts/new")}
                className="font-medium text-foreground underline underline-offset-4"
              >
                Add an account
              </Link>
            ) : null}
          </p>
        </div>
      </>
    );
  }

  const months = lastNMonths(ctx.today, 6);
  const summary = summarizeBalances(ctx.accounts);
  const [flow, categories, recent, contributions, members, market] = await Promise.all([
    cashFlowByMonth(ctx.workspaceId, months[0]!, monthEnd(ctx.today)),
    totalsByCategory(ctx.workspaceId, thisMonth, monthEnd(ctx.today)),
    recentTransactions(ctx.workspaceId, 5),
    shared ? contributionsByMember(scope.id) : Promise.resolve([]),
    shared ? getMemberDirectory(scope.id) : Promise.resolve([]),
    netWorthAtMarket(scope.id, ctx.accounts, summary),
  ]);
  const byMonth = new Map(flow.map((f) => [f.month, f]));
  const series = months.map((m) => ({
    month: m,
    income: byMonth.get(m)?.incomePaise ?? 0n,
    expense: byMonth.get(m)?.expensePaise ?? 0n,
  }));
  const current = series[series.length - 1]!;
  const net = current.income - current.expense;

  return (
    <>
      {header}
      <div className="flex flex-col gap-6">
        <BalanceSummaryCards
          summary={summary}
          netWorthMarket={market}
          analyticsHref={scopePath(scope, "/analytics")}
        />

        {splitCard}

        {shared ? (
          <ContributionsCard contributions={contributions} members={members} />
        ) : null}

        <section aria-label={`This month (${monthLabel(thisMonth, "long")})`}>
          <h2 className="mb-3 font-heading text-base font-semibold">
            This month · {monthLabel(thisMonth, "long")}
          </h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <MetricSlot
              label="Income"
              definition={
                shared
                  ? "Recognized income of the space. Member contributions are funding, not income."
                  : "Recognized income. Transfers and loans are not income."
              }
              value={current.income}
            />
            <MetricSlot
              label="Expenses"
              definition="Consumption spending, net of refunds. Card bill payments, transfers and investments are excluded."
              value={current.expense}
            />
            <MetricSlot
              label="Net cash flow"
              definition="Income minus expenses for the month."
              value={net}
            />
          </div>
        </section>

        <div className="grid gap-6 lg:grid-cols-2">
          <BudgetsCard
            scope={scope}
            today={ctx.today}
            categoryNames={ctx.categoryNames}
          />
          <GoalsCard scope={scope} />
        </div>

        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle>Income and expenses</CardTitle>
              <CardDescription>Last 6 months.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <CashFlowChart
                data={series.map((s) => ({
                  label: monthLabel(s.month),
                  income: paiseToRpc(s.income),
                  expense: paiseToRpc(s.expense),
                }))}
              />
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                  Show as table
                </summary>
                <table className="mt-2 w-full">
                  <caption className="sr-only">Monthly income and expenses</caption>
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th scope="col" className="py-1.5 font-medium">
                        Month
                      </th>
                      <th scope="col" className="py-1.5 text-right font-medium">
                        Income
                      </th>
                      <th scope="col" className="py-1.5 text-right font-medium">
                        Expenses
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {series.map((s) => (
                      <tr key={s.month} className="border-b last:border-0">
                        <th scope="row" className="py-1.5 text-left font-normal">
                          {monthLabel(s.month, "long")}
                        </th>
                        <td className="py-1.5 text-right font-mono tabular-nums">
                          {formatPaise(s.income)}
                        </td>
                        <td className="py-1.5 text-right font-mono tabular-nums">
                          {formatPaise(s.expense)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Spending by category</CardTitle>
              <CardDescription>This month, net of refunds.</CardDescription>
            </CardHeader>
            <CardContent>
              <CategoryBreakdown totals={categories} />
            </CardContent>
          </Card>
        </div>

        <section aria-labelledby="recent-heading" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="recent-heading" className="font-heading text-base font-semibold">
              Recent transactions
            </h2>
            <Link
              href={scopePath(scope, "/transactions")}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              View all
            </Link>
          </div>
          {recent.length > 0 ? (
            <TransactionList
              rows={recent}
              accountNames={ctx.accountNames}
              categoryNames={ctx.categoryNames}
              base={scope.base}
            />
          ) : (
            <p className="text-sm text-muted-foreground">No transactions yet.</p>
          )}
        </section>
      </div>
    </>
  );
}

/**
 * Your split balance in this space and your share of this month's split
 * expenses (ADR 0006). Separate from pooled balances and contributions.
 */
/** The budgets closest to (or over) their limit this month. */
async function BudgetsCard({
  scope,
  today,
  categoryNames,
}: {
  scope: WorkspaceScope;
  today: string;
  categoryNames: Map<string, string>;
}) {
  const [budgets, progress] = await Promise.all([
    listBudgets(scope.id),
    budgetProgress(scope.id, today),
  ]);
  const headlines = budgets
    .filter(
      (b) =>
        b.period === "monthly" ||
        (b.startsOn <= today && today <= (b.endsOn ?? b.startsOn)),
    )
    .flatMap((b) => {
      const p = progress.get(b.id);
      if (!p) return [];
      const limited: { label: string; line: ProgressLine }[] = [
        ...(p.overall.limitPaise !== null ? [{ label: b.name, line: p.overall }] : []),
        ...p.categories.map((c) => ({
          label: `${b.name} · ${categoryNames.get(c.categoryId!) ?? "Category"}`,
          line: c,
        })),
      ];
      return limited
        .sort((x, y) => (y.line.utilizationBp ?? 0) - (x.line.utilizationBp ?? 0))
        .slice(0, 1);
    })
    .sort((x, y) => (y.line.utilizationBp ?? 0) - (x.line.utilizationBp ?? 0))
    .slice(0, 3);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Budgets</CardTitle>
        <CardDescription>Closest to their limit this month.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {headlines.length === 0 ? (
          <p className="text-sm text-muted-foreground">No budgets running.</p>
        ) : (
          headlines.map((h) => <BudgetLine key={h.label} label={h.label} line={h.line} />)
        )}
        <Link
          href={scopePath(scope, "/budgets")}
          className={buttonVariants({ variant: "outline", className: "self-start" })}
        >
          {headlines.length === 0 && canManageSetup(scope)
            ? "Create a budget"
            : "See budgets"}
        </Link>
      </CardContent>
    </Card>
  );
}

async function GoalsCard({ scope }: { scope: WorkspaceScope }) {
  const goals = (await listGoals(scope.id))
    .filter((g) => g.status === "active")
    .slice(0, 3);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Savings goals</CardTitle>
        <CardDescription>
          Money set aside. Saving is never counted as spending.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {goals.length === 0 ? (
          <p className="text-sm text-muted-foreground">No active goals.</p>
        ) : (
          goals.map((g) => (
            <div key={g.id} className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <Link
                  href={scopePath(scope, `/savings/${g.id}`)}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {g.name}
                </Link>
                <span className="text-muted-foreground">{goalText(g)}</span>
              </div>
              <ProgressBar
                basisPoints={goalBasisPoints(g.targetPaise, g.savedPaise)}
                tone="goal"
              />
            </div>
          ))
        )}
        <Link
          href={scopePath(scope, "/savings")}
          className={buttonVariants({ variant: "outline", className: "self-start" })}
        >
          {goals.length === 0 && canManageSetup(scope)
            ? "Create a goal"
            : "See savings goals"}
        </Link>
      </CardContent>
    </Card>
  );
}

async function SplitBalanceCard({
  scope,
  from,
  to,
}: {
  scope: WorkspaceScope;
  from: string;
  to: string;
}) {
  const user = await requireUser();
  const [nets, share] = await Promise.all([
    memberBalances(scope.id),
    myShareBetween(scope.id, user.id, from, to),
  ]);
  const net = nets.find((n) => n.memberId === user.id)?.netPaise ?? 0n;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Split expenses</CardTitle>
        <CardDescription>
          Expenses members paid personally and shared. Pooled accounts are separate.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <dl className="grid gap-3 sm:grid-cols-2 sm:gap-8">
          <div>
            <dt className="text-xs text-muted-foreground">Your balance</dt>
            <dd className="text-lg font-medium">
              {net > 0n
                ? `You are owed ${formatPaise(net)}`
                : net < 0n
                  ? `You owe ${formatPaise(-net)}`
                  : "Settled up"}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Your share this month</dt>
            <dd className="font-mono text-lg font-medium tabular-nums">
              {formatPaise(share)}
            </dd>
          </div>
        </dl>
        <Link
          href={scopePath(scope, "/balances")}
          className={buttonVariants({ variant: "outline" })}
        >
          See balances
        </Link>
      </CardContent>
    </Card>
  );
}

/**
 * Net contributions per member since the space began (reversals net out).
 * Contributions fund the pooled accounts; they are not income.
 */
function ContributionsCard({
  contributions,
  members,
}: {
  contributions: ContributionTotal[];
  members: MemberView[];
}) {
  const totals = new Map(contributions.map((c) => [c.memberId, c.contributedPaise]));
  const rows = members
    .filter((m) => m.status === "active" || totals.has(m.userId))
    .map((m) => ({ ...m, paise: totals.get(m.userId) ?? 0n }));
  const total = rows.reduce((s, r) => s + r.paise, 0n);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Contributions by member</CardTitle>
        <CardDescription>
          Money each member has put into the shared accounts. Funding, not income.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <table className="w-full text-sm">
          <caption className="sr-only">Net contributions per member</caption>
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th scope="col" className="py-1.5 font-medium">
                Member
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                Contributed
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.userId} className="border-b last:border-0">
                <th scope="row" className="py-1.5 text-left font-normal">
                  {r.displayName}
                  {r.status === "removed" ? (
                    <span className="text-muted-foreground"> (former member)</span>
                  ) : null}
                </th>
                <td className="py-1.5 text-right font-mono tabular-nums">
                  {formatPaise(r.paise)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className="pt-2 text-left font-medium">
                Total
              </th>
              <td className="pt-2 text-right font-mono font-medium tabular-nums">
                {formatPaise(total)}
              </td>
            </tr>
          </tfoot>
        </table>
      </CardContent>
    </Card>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-label="Loading dashboard">
      <Skeleton className="h-16" />
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
      <Skeleton className="h-72" />
      <Skeleton className="h-48" />
    </div>
  );
}
