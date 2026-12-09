import type { Paise } from "./paise";

/**
 * Investment units (ADR 0009 Q3): integers with 6 decimal places, so
 * 1 unit = 1,000,000 micro-units. Like money, units are parsed from the
 * typed string and never pass through floating point.
 */
export type MicroUnits = bigint;

export const UNIT_SCALE = 1_000_000n;

/** Largest unit count the app sends: within Number's exact integer range. */
export const MAX_MICRO_UNITS: MicroUnits = 9_000_000_000_000_000n;

export type UnitsResult = { ok: true; micro: MicroUnits } | { ok: false; error: string };

/** Parses "12", "0.5", "1,250.123456" or "-3" (if allowed) into micro-units. */
export function parseUnits(
  input: string,
  options: { allowNegative?: boolean } = {},
): UnitsResult {
  const raw = input.trim();
  if (raw.length === 0) return { ok: false, error: "Enter the number of units." };
  const negative = raw.startsWith("-");
  if (negative && !options.allowNegative)
    return { ok: false, error: "Enter a positive number of units." };
  const unsigned = negative ? raw.slice(1).trim() : raw;
  if (!/^(\d{1,3}(,\d{2,3})*|\d+)(\.\d{1,6})?$/.test(unsigned)) {
    if (/\.\d{7,}$/.test(unsigned))
      return { ok: false, error: "Use at most 6 decimal places." };
    return { ok: false, error: "Enter a number of units, like 12.5." };
  }
  const [whole = "0", fraction = ""] = unsigned.replaceAll(",", "").split(".");
  const micro = BigInt(whole) * UNIT_SCALE + BigInt(fraction.padEnd(6, "0"));
  if (micro === 0n) return { ok: false, error: "Enter more than zero units." };
  if (micro > MAX_MICRO_UNITS) return { ok: false, error: "That is too many units." };
  return { ok: true, micro: negative ? -micro : micro };
}

/** 12500000n → "12.5"; trailing zeros dropped, digits grouped the Indian way. */
export function formatUnits(micro: MicroUnits): string {
  const negative = micro < 0n;
  const abs = negative ? -micro : micro;
  const whole = (abs / UNIT_SCALE).toString();
  const grouped =
    whole.length <= 3
      ? whole
      : `${whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${whole.slice(-3)}`;
  const fraction = (abs % UNIT_SCALE).toString().padStart(6, "0").replace(/0+$/, "");
  return `${negative ? "−" : ""}${grouped}${fraction ? `.${fraction}` : ""}`;
}

/** Plain string for a form field: 12500000n → "12.5". */
export function unitsToInput(micro: MicroUnits): string {
  return formatUnits(micro).replace("−", "-").replaceAll(",", "");
}

export function unitsFromDb(
  value: string | number | bigint | null | undefined,
): MicroUnits {
  if (value === null || value === undefined) return 0n;
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error("Unsafe unit value from database");
    return BigInt(value);
  }
  if (!/^-?\d+$/.test(value)) throw new Error("Invalid unit value from database");
  return BigInt(value);
}

export function unitsToRpc(micro: MicroUnits): number {
  if (micro > MAX_MICRO_UNITS || micro < -MAX_MICRO_UNITS)
    throw new Error("Units exceed the exact integer range");
  return Number(micro);
}

/** Integer division rounded half up (both arguments non-negative, b > 0). */
function divHalfUp(a: bigint, b: bigint): bigint {
  return (a * 2n + b) / (2n * b);
}

/**
 * Value of `micro` units at `pricePaise` per unit, rounded half up to the
 * paisa (ADR 0009 §1). Price is per whole unit.
 */
export function valueAtPrice(micro: MicroUnits, pricePaise: Paise): Paise {
  if (micro <= 0n || pricePaise <= 0n) return 0n;
  return divHalfUp(micro * pricePaise, UNIT_SCALE);
}

/**
 * Average cost of selling `units` out of a position (ADR 0009 Q2). Mirrors
 * private.average_cost in the database, which is what is actually posted.
 */
export function averageCost(
  costPaise: Paise,
  unitsHeld: MicroUnits,
  units: MicroUnits,
): Paise {
  if (unitsHeld <= 0n || units <= 0n) return 0n;
  if (units >= unitsHeld) return costPaise;
  return divHalfUp(costPaise * units, unitsHeld);
}

/** Price per whole unit for display only, e.g. cost ÷ units. Null if no units. */
export function pricePerUnit(amountPaise: Paise, micro: MicroUnits): Paise | null {
  if (micro <= 0n) return null;
  const negative = amountPaise < 0n;
  const abs = negative ? -amountPaise : amountPaise;
  const p = divHalfUp(abs * UNIT_SCALE, micro);
  return negative ? -p : p;
}

/**
 * Gain as a percentage of cost, in basis points (1% = 100), rounded half
 * away from zero. Null when there is no cost to compare with.
 */
export function gainBasisPoints(gainPaise: Paise, costPaise: Paise): number | null {
  if (costPaise <= 0n) return null;
  const negative = gainPaise < 0n;
  const abs = negative ? -gainPaise : gainPaise;
  const bp = divHalfUp(abs * 10_000n, costPaise);
  return Number(negative ? -bp : bp);
}

/** 1234 → "+12.34%", −50 → "−0.50%". */
export function formatGainPercent(basisPoints: number): string {
  const sign = basisPoints > 0 ? "+" : basisPoints < 0 ? "−" : "";
  const abs = Math.abs(basisPoints);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}%`;
}
