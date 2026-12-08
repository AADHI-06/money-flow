/**
 * Expense split allocation (ADR 0006 §3). Integer paise only.
 *
 * This is the preview copy. The database (`private.allocate_split`) is
 * authoritative; both are tested against tests/fixtures/split-allocation.json.
 *
 * - Participants are ordered by ascending user id (lower-case UUID text,
 *   which matches PostgreSQL's uuid ordering). That order breaks every tie.
 * - equal: floor(total / n) each; the first (total mod n) get 1 paisa more.
 * - exact: shares are given and must sum to the total.
 * - percentage (basis points summing to 10 000) and weights (1–1 000):
 *   largest-remainder method. Each gets floor(total × w / W); leftover paise
 *   go one each to the largest (total × w) mod W, ties in stable order.
 * - Every share must be at least 1 paisa.
 */
import { MAX_AMOUNT_PAISE, type Paise } from "./paise";

export const SPLIT_METHODS = ["equal", "exact", "percentage", "weights"] as const;
export type SplitMethod = (typeof SPLIT_METHODS)[number];

export const MAX_SPLIT_PARTICIPANTS = 50;
export const BASIS_POINTS_TOTAL = 10_000n;
export const MAX_WEIGHT = 1_000n;

export interface SplitInput {
  memberId: string;
  /** exact: paise; percentage: basis points; weights: weight; equal: unused. */
  value?: bigint;
}

export interface SplitShare {
  memberId: string;
  sharePaise: Paise;
  /** The input that produced the share (null for equal). */
  inputValue: bigint | null;
  /** 1-based position in the stable order. */
  position: number;
  /** True when this participant received one of the leftover paise. */
  gotRemainder: boolean;
}

export type SplitResult =
  { ok: true; shares: SplitShare[] } | { ok: false; error: string };

const fail = (error: string): SplitResult => ({ ok: false, error });

export function allocateSplit(
  totalPaise: Paise,
  method: SplitMethod,
  participants: readonly SplitInput[],
): SplitResult {
  if (totalPaise <= 0n || totalPaise > MAX_AMOUNT_PAISE) {
    return fail("Enter an amount greater than zero.");
  }
  const n = participants.length;
  if (n < 1 || n > MAX_SPLIT_PARTICIPANTS) {
    return fail(`Choose 1 to ${MAX_SPLIT_PARTICIPANTS} people to split with.`);
  }
  const ids = participants.map((p) => p.memberId.toLowerCase());
  if (new Set(ids).size !== n) return fail("Each person can appear only once.");

  const ordered = participants
    .map((p, i) => ({ id: ids[i]!, value: p.value }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const result = (shares: bigint[], extra: Set<number>, withInput: boolean) => {
    if (shares.some((s) => s < 1n)) {
      return fail("Everyone in the split needs a share of at least ₹0.01.");
    }
    return {
      ok: true as const,
      shares: ordered.map((p, i) => ({
        memberId: p.id,
        sharePaise: shares[i]!,
        inputValue: withInput ? p.value! : null,
        position: i + 1,
        gotRemainder: extra.has(i),
      })),
    };
  };

  if (method === "equal") {
    const count = BigInt(n);
    const base = totalPaise / count;
    const leftover = Number(totalPaise % count);
    const extra = new Set(Array.from({ length: leftover }, (_, i) => i));
    return result(
      ordered.map((_, i) => base + (extra.has(i) ? 1n : 0n)),
      extra,
      false,
    );
  }

  if (ordered.some((p) => p.value === undefined)) {
    return fail("Enter a value for everyone in the split.");
  }
  const values = ordered.map((p) => p.value!);

  if (method === "exact") {
    if (values.some((v) => v < 1n)) {
      return fail("Everyone in the split needs a share of at least ₹0.01.");
    }
    const sum = values.reduce((a, b) => a + b, 0n);
    if (sum !== totalPaise) return fail("The shares must add up to the total exactly.");
    return result(values, new Set(), true);
  }

  if (method === "percentage") {
    if (values.some((v) => v < 1n || v > BASIS_POINTS_TOTAL)) {
      return fail("Each percentage must be between 0.01% and 100%.");
    }
    if (values.reduce((a, b) => a + b, 0n) !== BASIS_POINTS_TOTAL) {
      return fail("The percentages must add up to 100%.");
    }
  } else if (values.some((v) => v < 1n || v > MAX_WEIGHT)) {
    return fail(`Each weight must be a whole number from 1 to ${MAX_WEIGHT}.`);
  }

  const weightTotal = values.reduce((a, b) => a + b, 0n);
  const shares = values.map((w) => (totalPaise * w) / weightTotal);
  const remainders = values.map((w) => (totalPaise * w) % weightTotal);
  const leftover = Number(totalPaise - shares.reduce((a, b) => a + b, 0n));
  const byRemainder = values
    .map((_, i) => i)
    .sort((a, b) =>
      remainders[a]! === remainders[b]!
        ? a - b
        : remainders[a]! > remainders[b]!
          ? -1
          : 1,
    );
  const extra = new Set(byRemainder.slice(0, leftover));
  return result(
    shares.map((s, i) => s + (extra.has(i) ? 1n : 0n)),
    extra,
    true,
  );
}

/**
 * Parses a percentage typed by a user ("33.33", "50", "12.5") into basis
 * points (1% = 100). Integer arithmetic only; at most 2 decimals.
 */
export function parsePercent(input: string): bigint | null {
  const raw = input.trim().replace(/%$/, "").trim();
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(raw);
  if (!match) return null;
  return BigInt(match[1]!) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
}

/** Formats basis points as a percentage, e.g. 3333n → "33.33%". */
export function formatPercent(basisPoints: bigint): string {
  const whole = basisPoints / 100n;
  const frac = basisPoints % 100n;
  return frac === 0n ? `${whole}%` : `${whole}.${frac.toString().padStart(2, "0")}%`;
}

export const SPLIT_METHOD_LABELS: Record<SplitMethod, string> = {
  equal: "Equally",
  exact: "Exact amounts",
  percentage: "Percentages",
  weights: "Shares",
};
