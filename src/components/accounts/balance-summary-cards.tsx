import Link from "next/link";

import { MetricSlot } from "@/components/dashboard/metric-slot";
import { formatPaise, type Paise } from "@/lib/money/paise";
import type { BalanceSummary } from "@/modules/accounts/model";

export const METRIC_DEFINITIONS = {
  available:
    "Bank balances + cash in hand. Excludes investments, credit limits and liabilities.",
  netWorth: "Bank + cash + investments + other assets − liabilities.",
  liabilities: "Credit cards, loans and other amounts you owe.",
} as const;

/** Available balance and net worth are always shown as separate metrics. */
export function BalanceSummaryCards({
  summary,
  showLiabilities = false,
  netWorthMarket = null,
  analyticsHref,
}: {
  summary: BalanceSummary | null;
  showLiabilities?: boolean;
  /** Net worth with holdings at their latest valuation (ADR 0009 Q1). */
  netWorthMarket?: Paise | null;
  /** Link to the workspace's Analytics page. */
  analyticsHref?: string;
}) {
  return (
    <section
      aria-label="Key metrics"
      className={
        showLiabilities ? "grid gap-4 sm:grid-cols-3" : "grid gap-4 sm:grid-cols-2"
      }
    >
      <MetricSlot
        label="Available balance"
        definition={METRIC_DEFINITIONS.available}
        value={summary?.availableBalance}
      />
      <MetricSlot
        label="Net worth"
        definition={METRIC_DEFINITIONS.netWorth}
        value={summary?.netWorth}
        extra={
          summary && (netWorthMarket !== null || analyticsHref) ? (
            <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
              {netWorthMarket !== null ? (
                <span>
                  At market value:{" "}
                  <span className="font-mono text-foreground tabular-nums">
                    {formatPaise(netWorthMarket)}
                  </span>{" "}
                  (your estimate)
                </span>
              ) : null}
              {analyticsHref ? (
                <Link href={analyticsHref} className="underline underline-offset-4">
                  Trends in Analytics
                </Link>
              ) : null}
            </p>
          ) : null
        }
      />
      {showLiabilities ? (
        <MetricSlot
          label="Liabilities"
          definition={METRIC_DEFINITIONS.liabilities}
          value={summary?.liabilities}
        />
      ) : null}
    </section>
  );
}
