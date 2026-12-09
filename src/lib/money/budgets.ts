import type { Paise } from "./paise";

/*
 * Pure budget and savings-goal helpers (ADR 0007). The database computes
 * spending and progress; these only present them. Integer paise only.
 */

export type BudgetState = "under" | "warning" | "over";

/** A state in words, never colour alone (docs/UI_UX_GUIDELINES.md). */
export const BUDGET_STATE_LABELS: Record<BudgetState, string> = {
  under: "On track",
  warning: "Near limit",
  over: "Over budget",
};

export function isBudgetState(value: unknown): value is BudgetState {
  return value === "under" || value === "warning" || value === "over";
}

/** Basis points (10000 = 100%) as a whole percentage, rounded down. */
export function formatUtilization(basisPoints: number): string {
  return `${Math.floor(Math.max(0, basisPoints) / 100)}%`;
}

/** Width of a progress bar in percent, 0–100. */
export function barPercent(basisPoints: number): number {
  return Math.min(100, Math.max(0, basisPoints / 100));
}

function monthIndex(iso: string): number {
  const [y, m] = iso.split("-").map(Number);
  if (!y || !m) throw new Error(`Invalid ISO date: ${iso}`);
  return y * 12 + (m - 1);
}

/**
 * Calendar months left to save in, counting the current month and the
 * target's month: a target later this month leaves 1. Null once the target
 * date has passed.
 */
export function monthsLeft(today: string, targetDate: string): number | null {
  if (targetDate < today) return null;
  return monthIndex(targetDate) - monthIndex(today) + 1;
}

/**
 * What to set aside each month to reach the target on time, in whole paise
 * rounded up. 0 once the target is reached; null without a target date or
 * after it has passed.
 */
export function monthlyAmountNeeded(
  targetPaise: Paise,
  savedPaise: Paise,
  today: string,
  targetDate: string | null,
): Paise | null {
  if (!targetDate) return null;
  const remaining = targetPaise - savedPaise;
  if (remaining <= 0n) return 0n;
  const months = monthsLeft(today, targetDate);
  if (months === null) return null;
  const n = BigInt(months);
  return (remaining + n - 1n) / n;
}

/** Progress towards a target in basis points, rounded down, capped at 10000. */
export function goalBasisPoints(targetPaise: Paise, savedPaise: Paise): number {
  if (targetPaise <= 0n || savedPaise <= 0n) return 0;
  const bp = (savedPaise * 10000n) / targetPaise;
  return Number(bp > 10000n ? 10000n : bp);
}
