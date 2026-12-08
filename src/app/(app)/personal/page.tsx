import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { BalanceSummaryCards } from "@/components/accounts/balance-summary-cards";
import { CashFlowChart } from "@/components/dashboard/cash-flow-chart";
import { CategoryBreakdown } from "@/components/dashboard/category-breakdown";
import { MetricSlot } from "@/components/dashboard/metric-slot";
import { PageHeader } from "@/components/layout/page-header";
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
import { getRoute } from "@/config/navigation";
import { lastNMonths, monthEnd, monthLabel, monthStart } from "@/lib/dates/months";
import { formatPaise, paiseToRpc } from "@/lib/money/paise";
import { summarizeBalances } from "@/modules/accounts/model";
import { loadPersonalLedgerContext } from "@/modules/transactions/context";
import {
  cashFlowByMonth,
  recentTransactions,
  totalsByCategory,
} from "@/modules/transactions/queries";

const route = getRoute("/personal");

export const metadata: Metadata = { title: route.label, description: route.description };

export default function PersonalDashboardPage() {
  return (
    <>
      <PageHeader
        title={route.label}
        description={route.description}
        context={route.context}
        actions={
          <Link href="/transactions/new" className={buttonVariants({ size: "lg" })}>
            <Plus aria-hidden />
            Add transaction
          </Link>
        }
      />
      <Suspense fallback={<DashboardSkeleton />}>
        <Dashboard />
      </Suspense>
    </>
  );
}

async function Dashboard() {
  const ctx = await loadPersonalLedgerContext();
  if (ctx.activeAccounts.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <BalanceSummaryCards summary={null} />
        <p className="text-sm text-muted-foreground">
          Add your accounts to see your available balance, net worth and cash flow.{" "}
          <Link
            href="/accounts/new"
            className="font-medium text-foreground underline underline-offset-4"
          >
            Add an account
          </Link>
        </p>
      </div>
    );
  }

  const months = lastNMonths(ctx.today, 6);
  const thisMonth = monthStart(ctx.today);
  const [flow, categories, recent] = await Promise.all([
    cashFlowByMonth(ctx.workspaceId, months[0]!, monthEnd(ctx.today)),
    totalsByCategory(ctx.workspaceId, thisMonth, monthEnd(ctx.today)),
    recentTransactions(ctx.workspaceId, 5),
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
    <div className="flex flex-col gap-6">
      <BalanceSummaryCards summary={summarizeBalances(ctx.accounts)} />

      <section aria-label={`This month (${monthLabel(thisMonth, "long")})`}>
        <h2 className="mb-3 font-heading text-base font-semibold">
          This month · {monthLabel(thisMonth, "long")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <MetricSlot
            label="Income"
            definition="Recognized income. Transfers and loans are not income."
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
            href="/transactions"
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
          />
        ) : (
          <p className="text-sm text-muted-foreground">No transactions yet.</p>
        )}
      </section>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-label="Loading dashboard">
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
      <Skeleton className="h-72" />
      <Skeleton className="h-48" />
    </div>
  );
}
