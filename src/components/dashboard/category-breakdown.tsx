import { formatPaise } from "@/lib/money/paise";
import type { CategoryTotal } from "@/modules/transactions/queries";

/**
 * Spending by category as a labelled list with proportional bars. The text
 * (name, amount, share) carries the meaning; bars are decorative.
 */
export function CategoryBreakdown({ totals }: { totals: CategoryTotal[] }) {
  const positive = totals.filter((t) => t.amountPaise > 0n);
  const sum = positive.reduce((s, t) => s + t.amountPaise, 0n);
  if (positive.length === 0 || sum === 0n) {
    return (
      <p className="text-sm text-muted-foreground">No spending recorded this month.</p>
    );
  }
  return (
    <ul className="flex flex-col gap-3" aria-label="Spending by category">
      {positive.slice(0, 8).map((t) => {
        // Integer percentage for display only (bigint, no float money math).
        const pct = Number((t.amountPaise * 100n) / sum);
        return (
          <li key={t.categoryId ?? "uncategorized"} className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate">{t.name}</span>
              <span className="shrink-0 font-mono tabular-nums">
                {formatPaise(t.amountPaise)}{" "}
                <span className="text-xs text-muted-foreground">({pct}%)</span>
              </span>
            </div>
            <div
              className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
              aria-hidden
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${Math.max(pct, 1)}%` }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
