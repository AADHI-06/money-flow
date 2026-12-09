import "server-only";

import { type CsvCell, paiseToCsvNumber } from "@/lib/csv/export";
import { type Paise, sumPaise } from "@/lib/money/paise";
import { summarizeBalances } from "@/modules/accounts/model";
import { listAccounts } from "@/modules/accounts/queries";
import { listCategories } from "@/modules/transactions/queries";

import {
  bucketLabel,
  type CategoryGroup,
  type FlowRow,
  type FlowTotals,
  flowTotals,
  type NetWorthPoint,
  netWorthPeriod,
  type Period,
  periodLabel,
  previousPeriod,
  type ResolvedRange,
  rollupCategories,
  samePeriodLastYear,
} from "./model";
import {
  type AccountAmount,
  getAccountAmounts,
  getCategoryAmounts,
  getFlows,
  getNetWorthSeries,
} from "./queries";

/*
 * One analytics report for a workspace and range (ADR 0009 §2), used by
 * the page and the CSV export alike. Every figure comes from the ledger
 * through SECURITY INVOKER functions; `reconciled` cross-checks them.
 */

export interface Comparison {
  label: string;
  period: Period;
  totals: FlowTotals;
}

export interface AccountRow {
  accountId: string | null;
  name: string;
  incomePaise: Paise;
  expensePaise: Paise;
}

export interface AnalyticsReport {
  range: ResolvedRange;
  flows: FlowRow[];
  totals: FlowTotals;
  previous: Comparison;
  lastYear: Comparison;
  expenseGroups: CategoryGroup[];
  incomeGroups: CategoryGroup[];
  accounts: AccountRow[];
  netWorthPeriod: Period;
  netWorth: NetWorthPoint[];
  /** Category and account breakdowns add up to the flow totals. */
  breakdownsMatch: boolean;
  /**
   * Latest net worth at cost equals today's account balances. Null when the
   * range ends before today (nothing to compare with).
   */
  netWorthMatches: boolean | null;
  anyMarketValue: boolean;
}

async function totalsFor(workspaceId: string, period: Period): Promise<FlowTotals> {
  // Yearly groups: at most a handful of rows, summed here.
  return flowTotals(await getFlows(workspaceId, period, "year"));
}

export async function loadAnalytics(
  workspaceId: string,
  range: ResolvedRange,
  today: string,
): Promise<AnalyticsReport> {
  const period = { from: range.from, to: range.to };
  const prev = previousPeriod(period);
  const lastYear = samePeriodLastYear(period);
  const nwPeriod = netWorthPeriod(period);
  const [
    flows,
    prevTotals,
    lastYearTotals,
    categoryRows,
    accountRows,
    netWorth,
    accounts,
    categories,
  ] = await Promise.all([
    getFlows(workspaceId, period, range.bucket),
    totalsFor(workspaceId, prev),
    totalsFor(workspaceId, lastYear),
    getCategoryAmounts(workspaceId, period),
    getAccountAmounts(workspaceId, period),
    getNetWorthSeries(workspaceId, nwPeriod),
    listAccounts(workspaceId),
    listCategories(workspaceId),
  ]);

  const totals = flowTotals(flows);
  const catInfo = categories.map((c) => ({
    id: c.id,
    name: c.name,
    parentId: c.parentId,
  }));
  const expenseGroups = rollupCategories(categoryRows, catInfo, "expense");
  const incomeGroups = rollupCategories(categoryRows, catInfo, "income");
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  const accountList = accountRows
    .filter((a) => a.incomePaise !== 0n || a.expensePaise !== 0n)
    .map((a: AccountAmount) => ({
      accountId: a.accountId,
      name: a.accountId
        ? (names.get(a.accountId) ?? "Another account")
        : "No account of this space",
      incomePaise: a.incomePaise,
      expensePaise: a.expensePaise,
    }))
    .sort((a, b) =>
      a.expensePaise < b.expensePaise
        ? 1
        : a.expensePaise > b.expensePaise
          ? -1
          : a.name.localeCompare(b.name),
    );

  const sum = (xs: readonly { totalPaise: Paise }[]) =>
    sumPaise(xs.map((x) => x.totalPaise));
  const breakdownsMatch =
    sum(expenseGroups) === totals.expensePaise &&
    sum(incomeGroups) === totals.incomePaise &&
    sumPaise(accountList.map((a) => a.expensePaise)) === totals.expensePaise &&
    sumPaise(accountList.map((a) => a.incomePaise)) === totals.incomePaise;

  const latest = netWorth.at(-1);
  const netWorthMatches =
    latest && range.to >= today
      ? latest.netWorthPaise === summarizeBalances(accounts).netWorth
      : null;

  return {
    range,
    flows,
    totals,
    previous: { label: periodLabel(prev), period: prev, totals: prevTotals },
    lastYear: { label: periodLabel(lastYear), period: lastYear, totals: lastYearTotals },
    expenseGroups,
    incomeGroups,
    accounts: accountList,
    netWorthPeriod: nwPeriod,
    netWorth,
    breakdownsMatch,
    netWorthMatches,
    anyMarketValue: netWorth.some((p) => p.netWorthMarketPaise !== p.netWorthPaise),
  };
}

export const ANALYTICS_REPORTS = [
  "flows",
  "categories",
  "accounts",
  "net_worth",
] as const;
export type AnalyticsReportKind = (typeof ANALYTICS_REPORTS)[number];

const money = (p: Paise): CsvCell => ({ number: paiseToCsvNumber(p) });

/** The report on screen as CSV rows (escaped by toCsv). */
export function reportRows(
  report: AnalyticsReport,
  kind: AnalyticsReportKind,
): CsvCell[][] {
  switch (kind) {
    case "flows":
      return [
        [
          "Period starting",
          "Group",
          "Income (INR)",
          "Expenses (INR)",
          "Cash flow (INR)",
          "Realized investment gain (INR)",
        ],
        ...report.flows.map((r) => [
          r.bucketStart,
          bucketLabel(r.bucketStart, report.range.bucket),
          money(r.incomePaise),
          money(r.expensePaise),
          money(r.incomePaise - r.expensePaise),
          money(r.investmentGainPaise),
        ]),
        [
          null,
          "Total",
          money(report.totals.incomePaise),
          money(report.totals.expensePaise),
          money(report.totals.cashFlowPaise),
          money(report.totals.investmentGainPaise),
        ],
      ];
    case "categories": {
      const rows: CsvCell[][] = [["Type", "Category", "Subcategory", "Amount (INR)"]];
      for (const [label, groups] of [
        ["Expense", report.expenseGroups],
        ["Income", report.incomeGroups],
      ] as const) {
        for (const g of groups) {
          rows.push([label, g.name, null, money(g.totalPaise)]);
          for (const c of g.children)
            rows.push([label, g.name, c.name, money(c.amountPaise)]);
        }
      }
      return rows;
    }
    case "accounts":
      return [
        ["Account", "Income paid in (INR)", "Expenses paid from (INR)"],
        ...report.accounts.map((a) => [
          a.name,
          money(a.incomePaise),
          money(a.expensePaise),
        ]),
      ];
    case "net_worth":
      return [
        [
          "Month end",
          "Bank (INR)",
          "Cash (INR)",
          "Investments at cost (INR)",
          "Other assets (INR)",
          "Liabilities (INR)",
          "Net worth at cost (INR)",
          "Investments at market value (INR)",
          "Net worth at market value (INR)",
        ],
        ...report.netWorth.map((p) => [
          p.monthEnd,
          money(p.bankPaise),
          money(p.cashPaise),
          money(p.investmentsPaise),
          money(p.otherAssetsPaise),
          money(p.liabilitiesPaise),
          money(p.netWorthPaise),
          money(p.investmentsMarketPaise),
          money(p.netWorthMarketPaise),
        ]),
      ];
  }
}
