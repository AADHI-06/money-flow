import { CircleCheck, Download, TriangleAlert } from "lucide-react";

import { NetWorthChart } from "@/components/analytics/net-worth-chart";
import { CashFlowChart } from "@/components/dashboard/cash-flow-chart";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { monthLabel } from "@/lib/dates/months";
import { formatPaise, type Paise } from "@/lib/money/paise";
import {
  BUCKET_LABELS,
  BUCKETS,
  bucketLabel,
  type CategoryGroup,
  compareText,
  periodLabel,
  RANGE_LABELS,
  RANGE_PRESETS,
  resolveRange,
} from "@/modules/analytics/model";
import {
  type AnalyticsReport,
  type Comparison,
  loadAnalytics,
} from "@/modules/analytics/report";
import { loadLedgerContext } from "@/modules/transactions/context";
import { scopePath, type WorkspaceScope } from "@/modules/workspaces/scope";

import { ScopedHeader } from "./scoped";

type SearchParams = Record<string, string | string[] | undefined>;

const SELECT =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Safe for charts: amounts within Number's exact range (the DB caps them). */
const num = (p: Paise) => Number(p);

function Money({ value, sign = false }: { value: Paise; sign?: boolean }) {
  return (
    <span className="font-mono tabular-nums">
      {formatPaise(value, sign ? { signDisplay: "always" } : {})}
    </span>
  );
}

export async function AnalyticsScreen({
  scope,
  flags,
}: {
  scope: WorkspaceScope;
  flags: SearchParams;
}) {
  const ctx = await loadLedgerContext(scope);
  const input = {
    range: one(flags.range),
    from: one(flags.from),
    to: one(flags.to),
    group: one(flags.group),
  };
  const range = resolveRange(input, ctx.today);
  const report = await loadAnalytics(scope.id, range, ctx.today);
  const query = new URLSearchParams({
    range: range.preset,
    group: range.bucket,
    ...(range.preset === "custom" ? { from: range.from, to: range.to } : {}),
  });
  const exportHref = (report: string) =>
    `/api/workspaces/${scope.id}/export/analytics.csv?report=${report}&${query}`;

  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Analytics"
        description="Income, spending, cash flow and net worth, worked out from your ledger."
      />
      <div className="flex flex-col gap-6">
        <RangeForm
          action={scopePath(scope, "/analytics")}
          preset={range.preset}
          from={input.from ?? range.from}
          to={input.to ?? range.to}
          bucket={range.bucket}
        />
        {range.error ? (
          <Alert variant="destructive">
            <TriangleAlert aria-hidden />
            <AlertDescription>{range.error} Showing this month instead.</AlertDescription>
          </Alert>
        ) : null}
        {range.coarsened ? (
          <p className="text-sm text-muted-foreground">
            Grouped by {BUCKET_LABELS[range.bucket].toLowerCase()}: a finer grouping would
            give too many groups for this range.
          </p>
        ) : null}

        <ReconciliationNote report={report} />

        <section aria-labelledby="totals" className="flex flex-col gap-3">
          <h2 id="totals" className="font-heading text-base font-semibold">
            {range.label}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <TotalCard
              title="Income"
              value={report.totals.incomePaise}
              pick={(c) => c.totals.incomePaise}
              report={report}
            />
            <TotalCard
              title="Expenses"
              value={report.totals.expensePaise}
              pick={(c) => c.totals.expensePaise}
              report={report}
            />
            <TotalCard
              title="Cash flow"
              hint="Income minus expenses"
              value={report.totals.cashFlowPaise}
              pick={(c) => c.totals.cashFlowPaise}
              report={report}
              sign
            />
            <TotalCard
              title="Realized investment gains"
              hint="Not counted as income"
              value={report.totals.investmentGainPaise}
              pick={(c) => c.totals.investmentGainPaise}
              report={report}
              sign
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Transfers between your accounts, contributions, savings, card bill payments,
            loan principal and investment purchases aren&apos;t income or spending, so
            they aren&apos;t counted. Each entry counts on its own date, including
            reversals.
          </p>
        </section>

        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle>Income and expenses</CardTitle>
              <CardDescription>
                By {BUCKET_LABELS[range.bucket].toLowerCase()}
              </CardDescription>
            </div>
            <ExportLink href={exportHref("flows")} />
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <CashFlowChart
              data={report.flows.map((r) => ({
                label:
                  range.bucket === "month"
                    ? monthLabel(r.bucketStart)
                    : bucketLabel(r.bucketStart, range.bucket).replace("Week of ", ""),
                income: num(r.incomePaise),
                expense: num(r.expensePaise),
              }))}
            />
            <details open={report.flows.length <= 13}>
              <summary className="cursor-pointer text-sm text-muted-foreground">
                Show as a table
              </summary>
              <div className="mt-2 max-h-96 overflow-auto rounded-xl border">
                <table className="w-full text-sm">
                  <caption className="sr-only">
                    Income and expenses for {range.label}
                  </caption>
                  <thead className="sticky top-0 bg-background text-left text-xs text-muted-foreground">
                    <tr className="border-b">
                      <th scope="col" className="p-2 font-medium">
                        Period
                      </th>
                      <th scope="col" className="p-2 text-right font-medium">
                        Income
                      </th>
                      <th scope="col" className="p-2 text-right font-medium">
                        Expenses
                      </th>
                      <th scope="col" className="p-2 text-right font-medium">
                        Cash flow
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {report.flows.map((r) => (
                      <tr key={r.bucketStart}>
                        <th scope="row" className="p-2 text-left font-normal">
                          {bucketLabel(r.bucketStart, range.bucket)}
                        </th>
                        <td className="p-2 text-right">
                          <Money value={r.incomePaise} />
                        </td>
                        <td className="p-2 text-right">
                          <Money value={r.expensePaise} />
                        </td>
                        <td className="p-2 text-right">
                          <Money value={r.incomePaise - r.expensePaise} sign />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t font-medium">
                    <tr>
                      <th scope="row" className="p-2 text-left">
                        Total
                      </th>
                      <td className="p-2 text-right">
                        <Money value={report.totals.incomePaise} />
                      </td>
                      <td className="p-2 text-right">
                        <Money value={report.totals.expensePaise} />
                      </td>
                      <td className="p-2 text-right">
                        <Money value={report.totals.cashFlowPaise} sign />
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </details>
          </CardContent>
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle>By category</CardTitle>
                <CardDescription>
                  Subcategories are included in their main category.
                </CardDescription>
              </div>
              <ExportLink href={exportHref("categories")} />
            </CardHeader>
            <CardContent className="flex flex-col gap-6">
              <CategoryTable
                title="Expenses"
                groups={report.expenseGroups}
                total={report.totals.expensePaise}
              />
              <CategoryTable
                title="Income"
                groups={report.incomeGroups}
                total={report.totals.incomePaise}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle>By account</CardTitle>
                <CardDescription>
                  Expenses by the account they were paid from; income by the account it
                  was paid into.
                </CardDescription>
              </div>
              <ExportLink href={exportHref("accounts")} />
            </CardHeader>
            <CardContent>
              {report.accounts.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No income or expenses in this period.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border">
                  <table className="w-full text-sm">
                    <caption className="sr-only">Income and expenses by account</caption>
                    <thead className="text-left text-xs text-muted-foreground">
                      <tr className="border-b">
                        <th scope="col" className="p-2 font-medium">
                          Account
                        </th>
                        <th scope="col" className="p-2 text-right font-medium">
                          Income
                        </th>
                        <th scope="col" className="p-2 text-right font-medium">
                          Expenses
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {report.accounts.map((a) => (
                        <tr key={a.accountId ?? "none"}>
                          <th scope="row" className="p-2 text-left font-normal">
                            {a.name}
                          </th>
                          <td className="p-2 text-right">
                            <Money value={a.incomePaise} />
                          </td>
                          <td className="p-2 text-right">
                            <Money value={a.expensePaise} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <NetWorthCard report={report} exportHref={exportHref("net_worth")} />
      </div>
    </>
  );
}

function RangeForm({
  action,
  preset,
  from,
  to,
  bucket,
}: {
  action: string;
  preset: string;
  from: string;
  to: string;
  bucket: string;
}) {
  return (
    <form
      method="get"
      action={action}
      className="grid items-end gap-3 rounded-xl border p-4 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]"
      aria-label="Report range"
    >
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Range
        <select name="range" defaultValue={preset} className={SELECT}>
          {RANGE_PRESETS.map((p) => (
            <option key={p} value={p}>
              {RANGE_LABELS[p]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        From
        <input type="date" name="from" defaultValue={from} className={SELECT} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        To
        <input type="date" name="to" defaultValue={to} className={SELECT} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Group by
        <select name="group" defaultValue={bucket} className={SELECT}>
          {BUCKETS.map((b) => (
            <option key={b} value={b}>
              {BUCKET_LABELS[b]}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit">Show</Button>
      <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-5">
        From and To are used when Range is Custom dates.
      </p>
    </form>
  );
}

function ReconciliationNote({ report }: { report: AnalyticsReport }) {
  const ok = report.breakdownsMatch && report.netWorthMatches !== false;
  return (
    <Alert role="status" variant={ok ? "default" : "destructive"}>
      {ok ? <CircleCheck aria-hidden /> : <TriangleAlert aria-hidden />}
      <AlertDescription>
        {ok
          ? report.netWorthMatches
            ? "Matches your ledger: the category and account breakdowns add up to the totals, and net worth equals today's account balances."
            : "Matches your ledger: the category and account breakdowns add up to the totals."
          : report.breakdownsMatch
            ? "Net worth at the end of this range differs from today's balances because of entries dated after it."
            : "These figures don't add up. Please reload the page; if it persists, report it."}
      </AlertDescription>
    </Alert>
  );
}

function TotalCard({
  title,
  hint,
  value,
  pick,
  report,
  sign = false,
}: {
  title: string;
  hint?: string;
  value: Paise;
  pick: (c: Comparison) => Paise;
  report: AnalyticsReport;
  sign?: boolean;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>
          {title}
          {hint ? <span className="block text-xs">{hint}</span> : null}
        </CardDescription>
        <CardTitle className="text-xl">
          <Money value={value} sign={sign} />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-1 text-xs text-muted-foreground">
        <span>{compareText(value, pick(report.previous), report.previous.label)}</span>
        <span>{compareText(value, pick(report.lastYear), report.lastYear.label)}</span>
      </CardContent>
    </Card>
  );
}

function CategoryTable({
  title,
  groups,
  total,
}: {
  title: string;
  groups: CategoryGroup[];
  total: Paise;
}) {
  const share = (p: Paise) =>
    total > 0n && p > 0n
      ? `${(p * 1000n + total / 2n) / total / 10n}.${((p * 1000n + total / 2n) / total) % 10n}%`
      : "";
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">None in this period.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <caption className="sr-only">{title} by category</caption>
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="p-2 font-medium">
                  Category
                </th>
                <th scope="col" className="p-2 text-right font-medium">
                  Amount
                </th>
                <th scope="col" className="p-2 text-right font-medium">
                  Share
                </th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <CategoryRows key={g.id ?? "none"} group={g} share={share} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CategoryRows({
  group,
  share,
}: {
  group: CategoryGroup;
  share: (p: Paise) => string;
}) {
  return (
    <>
      <tr className="border-t first:border-t-0">
        <th scope="row" className="p-2 text-left font-medium">
          {group.name}
        </th>
        <td className="p-2 text-right">
          <Money value={group.totalPaise} />
        </td>
        <td className="p-2 text-right text-xs text-muted-foreground">
          {share(group.totalPaise)}
        </td>
      </tr>
      {group.children.map((c) => (
        <tr key={c.id}>
          <th
            scope="row"
            className="py-1 pr-2 pl-6 text-left text-xs font-normal text-muted-foreground"
          >
            {c.name}
          </th>
          <td className="py-1 pr-2 text-right text-xs">
            <Money value={c.amountPaise} />
          </td>
          <td />
        </tr>
      ))}
    </>
  );
}

function NetWorthCard({
  report,
  exportHref,
}: {
  report: AnalyticsReport;
  exportHref: string;
}) {
  const latest = report.netWorth.at(-1);
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle>Net worth</CardTitle>
          <CardDescription>
            Month by month, {periodLabel(report.netWorthPeriod)}. Bank + cash +
            investments + other assets − liabilities.
          </CardDescription>
        </div>
        <ExportLink href={exportHref} />
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {latest ? (
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">
                At cost, {monthLabel(latest.monthEnd, "long")}
              </dt>
              <dd className="text-lg">
                <Money value={latest.netWorthPaise} />
              </dd>
            </div>
            {report.anyMarketValue ? (
              <div>
                <dt className="text-xs text-muted-foreground">
                  At market value (estimate)
                </dt>
                <dd className="text-lg">
                  <Money value={latest.netWorthMarketPaise} />
                </dd>
              </div>
            ) : null}
            <div>
              <dt className="text-xs text-muted-foreground">
                Available balance (bank + cash)
              </dt>
              <dd className="text-lg">
                <Money value={latest.bankPaise + latest.cashPaise} />
              </dd>
            </div>
          </dl>
        ) : null}
        <NetWorthChart
          data={report.netWorth.map((p) => ({
            label: monthLabel(p.monthEnd),
            cost: num(p.netWorthPaise),
            ...(report.anyMarketValue ? { market: num(p.netWorthMarketPaise) } : {}),
          }))}
        />
        {report.anyMarketValue ? (
          <p className="text-xs text-muted-foreground">
            Market value uses each holding&apos;s latest valuation that is at least as
            recent as its last purchase or sale. Valuations are your own estimates; the
            ledger stays at cost.
          </p>
        ) : null}
        <details>
          <summary className="cursor-pointer text-sm text-muted-foreground">
            Show as a table
          </summary>
          <div className="mt-2 max-h-96 overflow-auto rounded-xl border">
            <table className="w-full text-sm">
              <caption className="sr-only">Net worth by month</caption>
              <thead className="sticky top-0 bg-background text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th scope="col" className="p-2 font-medium">
                    Month end
                  </th>
                  <th scope="col" className="p-2 text-right font-medium">
                    Assets
                  </th>
                  <th scope="col" className="p-2 text-right font-medium">
                    Liabilities
                  </th>
                  <th scope="col" className="p-2 text-right font-medium">
                    Net worth at cost
                  </th>
                  {report.anyMarketValue ? (
                    <th scope="col" className="p-2 text-right font-medium">
                      At market value
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y">
                {report.netWorth.map((p) => (
                  <tr key={p.monthEnd}>
                    <th scope="row" className="p-2 text-left font-normal">
                      {monthLabel(p.monthEnd, "long")}
                    </th>
                    <td className="p-2 text-right">
                      <Money
                        value={
                          p.bankPaise +
                          p.cashPaise +
                          p.investmentsPaise +
                          p.otherAssetsPaise
                        }
                      />
                    </td>
                    <td className="p-2 text-right">
                      <Money value={p.liabilitiesPaise} />
                    </td>
                    <td className="p-2 text-right">
                      <Money value={p.netWorthPaise} />
                    </td>
                    {report.anyMarketValue ? (
                      <td className="p-2 text-right">
                        <Money value={p.netWorthMarketPaise} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}

function ExportLink({ href }: { href: string }) {
  return (
    <a
      href={href}
      className="inline-flex items-center gap-1.5 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
    >
      <Download className="size-4" aria-hidden />
      Export CSV
    </a>
  );
}
