import "server-only";

import { monthEnd, monthStart } from "@/lib/dates/months";
import type { Paise } from "@/lib/money/paise";
import type { BalanceSummary } from "@/modules/accounts/model";
import type { AccountView } from "@/modules/accounts/queries";
import {
  portfolioTotals,
  summarizeInvestmentAccounts,
} from "@/modules/investments/model";
import { listHoldings } from "@/modules/investments/queries";

import { flowTotals, type FlowTotals } from "./model";
import { getFlows } from "./queries";

/*
 * Small figures for dashboards and the combined overview (ADR 0009 §3–4).
 * Market value is an estimate from the user's own valuations; the ledger,
 * and net worth at cost, are unchanged by it (Q1).
 */

/**
 * Net worth with each valued holding at its latest valuation. Null when no
 * holding has a valuation, so callers show only the figure at cost.
 */
export async function netWorthAtMarket(
  workspaceId: string,
  accounts: readonly AccountView[],
  summary: BalanceSummary,
): Promise<Paise | null> {
  if (!accounts.some((a) => a.type === "investment")) return null;
  const holdings = await listHoldings(workspaceId);
  const totals = portfolioTotals(summarizeInvestmentAccounts(accounts, holdings));
  return totals.anyValuation ? summary.netWorth + totals.unrealizedPaise : null;
}

export async function thisMonthFlows(
  workspaceId: string,
  today: string,
): Promise<FlowTotals> {
  return flowTotals(
    await getFlows(
      workspaceId,
      { from: monthStart(today), to: monthEnd(today) },
      "month",
    ),
  );
}
