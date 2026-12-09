import { type Paise, sumPaise } from "@/lib/money/paise";
import type { MicroUnits } from "@/lib/money/units";
import type { AccountType } from "@/modules/accounts/model";

import type { AssetClass } from "./schemas";

/* Pure portfolio calculations (ADR 0009 §1). No database access. */

export interface HoldingView {
  id: string;
  accountId: string;
  name: string;
  assetClass: AssetClass;
  status: "active" | "archived";
  unitsMicro: MicroUnits;
  costPaise: Paise;
  firstBoughtOn: string | null;
  realizedPaise: Paise;
  incomePaise: Paise;
  /** Latest valuation, if any. */
  valuationPaise: Paise | null;
  valuedOn: string | null;
}

/**
 * Market value of a holding: its latest valuation, or its cost when it has
 * none (or no units are left). `estimated` is true when a valuation is used.
 */
export function marketValue(h: HoldingView): { valuePaise: Paise; estimated: boolean } {
  if (h.unitsMicro > 0n && h.valuationPaise !== null)
    return { valuePaise: h.valuationPaise, estimated: true };
  return { valuePaise: h.costPaise, estimated: false };
}

export interface InvestmentAccountSummary {
  accountId: string;
  name: string;
  status: "active" | "archived";
  /** Ledger balance: the cost of everything in the account. */
  balancePaise: Paise;
  holdings: HoldingView[];
  /** Balance not covered by any holding (opening balances, older entries). */
  unassignedPaise: Paise;
}

/**
 * Groups holdings by investment account. Holdings plus the "Not in a
 * holding" line always add up to the account's ledger balance (ADR 0009 §1).
 */
export function summarizeInvestmentAccounts(
  accounts: readonly {
    id: string;
    name: string;
    type: AccountType;
    status: "active" | "archived";
    balancePaise: Paise;
  }[],
  holdings: readonly HoldingView[],
): InvestmentAccountSummary[] {
  return accounts
    .filter((a) => a.type === "investment")
    .map((a) => {
      const own = holdings.filter((h) => h.accountId === a.id);
      return {
        accountId: a.id,
        name: a.name,
        status: a.status,
        balancePaise: a.balancePaise,
        holdings: own,
        unassignedPaise: a.balancePaise - sumPaise(own.map((h) => h.costPaise)),
      };
    })
    .filter(
      (s) => s.status === "active" || s.balancePaise !== 0n || s.holdings.length > 0,
    );
}

export interface PortfolioTotals {
  costPaise: Paise;
  marketPaise: Paise;
  unrealizedPaise: Paise;
  realizedPaise: Paise;
  incomePaise: Paise;
  /** True when any holding's market value comes from a valuation. */
  anyValuation: boolean;
}

/** Totals over investment accounts; unassigned balances count at cost. */
export function portfolioTotals(
  summaries: readonly InvestmentAccountSummary[],
): PortfolioTotals {
  let cost = 0n;
  let market = 0n;
  let realized = 0n;
  let income = 0n;
  let anyValuation = false;
  for (const s of summaries) {
    cost += s.balancePaise;
    market += s.unassignedPaise;
    for (const h of s.holdings) {
      const m = marketValue(h);
      market += m.valuePaise;
      anyValuation ||= m.estimated;
      realized += h.realizedPaise;
      income += h.incomePaise;
    }
  }
  return {
    costPaise: cost,
    marketPaise: market,
    unrealizedPaise: market - cost,
    realizedPaise: realized,
    incomePaise: income,
    anyValuation,
  };
}
