import { barPercent, type BudgetState } from "@/lib/money/budgets";
import { cn } from "@/lib/utils";

const TONE: Record<BudgetState | "goal", string> = {
  under: "bg-primary",
  warning: "bg-amber-500 dark:bg-amber-400",
  over: "bg-destructive",
  goal: "bg-emerald-600 dark:bg-emerald-500",
};

/**
 * A thin bar. Decorative: the same figures and state are always written out
 * next to it, so colour is never the only signal.
 */
export function ProgressBar({
  basisPoints,
  tone,
  className,
}: {
  basisPoints: number;
  tone: BudgetState | "goal";
  className?: string;
}) {
  return (
    <div
      aria-hidden
      className={cn("h-2 w-full overflow-hidden rounded-full bg-muted", className)}
    >
      <div
        className={cn("h-full rounded-full", TONE[tone])}
        style={{ width: `${barPercent(basisPoints)}%` }}
      />
    </div>
  );
}
