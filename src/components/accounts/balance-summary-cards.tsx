import { MetricSlot } from "@/components/dashboard/metric-slot";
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
}: {
  summary: BalanceSummary | null;
  showLiabilities?: boolean;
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
