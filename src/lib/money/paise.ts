/**
 * INR money helpers. All amounts are integer paise as `bigint`
 * (docs/FINANCIAL_RULES.md §1). Floating-point is never used: parsing works
 * on the decimal string, formatting works on integer division.
 */
export type Paise = bigint;

/** Upper bound for a single amount (₹10 lakh crore), mirrored in the DB. */
export const MAX_AMOUNT_PAISE: Paise = 1_000_000_000_000_000n;

export type ParseResult = { ok: true; paise: Paise } | { ok: false; error: string };

/**
 * Parses a rupee amount typed by a user ("1,23,456.78", "250", "0.5") into
 * paise. Rejects anything that cannot be represented exactly in paise.
 */
export function parseRupees(
  input: string,
  options: { allowNegative?: boolean; allowZero?: boolean } = {},
): ParseResult {
  const raw = input.trim().replace(/^₹\s*/, "");
  if (raw.length === 0) return { ok: false, error: "Enter an amount." };

  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1).trim() : raw;
  if (negative && !options.allowNegative) {
    return { ok: false, error: "Enter a positive amount." };
  }

  // Digits with optional Indian/Western thousands separators, optional 1–2 decimals.
  if (!/^(\d{1,3}(,\d{2,3})*|\d+)(\.\d{1,2})?$/.test(unsigned)) {
    if (/\.\d{3,}$/.test(unsigned)) {
      return { ok: false, error: "Use at most 2 decimal places." };
    }
    return { ok: false, error: "Enter a valid amount, like 1,250.50." };
  }

  const [whole = "0", fraction = ""] = unsigned.replaceAll(",", "").split(".");
  const paise = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  const signed = negative ? -paise : paise;

  if (signed === 0n && !options.allowZero) {
    return { ok: false, error: "Enter an amount greater than zero." };
  }
  if (paise > MAX_AMOUNT_PAISE) return { ok: false, error: "Amount is too large." };
  return { ok: true, paise: signed };
}

/** Groups digits the Indian way: 12,34,56,789. */
function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
}

/** Formats paise as INR, e.g. 12345678n → "₹1,23,456.78". */
export function formatPaise(
  paise: Paise,
  options: { symbol?: boolean; signDisplay?: "auto" | "always" } = {},
): string {
  const { symbol = true, signDisplay = "auto" } = options;
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const rupees = groupIndian((abs / 100n).toString());
  const fraction = (abs % 100n).toString().padStart(2, "0");
  const sign = negative ? "−" : signDisplay === "always" && abs > 0n ? "+" : "";
  return `${sign}${symbol ? "₹" : ""}${rupees}.${fraction}`;
}

/** Plain decimal rupee string for form inputs, e.g. 125050n → "1250.50". */
export function paiseToRupeeString(paise: Paise): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  return `${negative ? "-" : ""}${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`;
}

/**
 * Converts a value read from the database/API into paise. Accepts integer
 * strings (preferred: balances are sent as text) or safe integers.
 */
export function paiseFromDb(value: string | number | bigint | null | undefined): Paise {
  if (value === null || value === undefined) return 0n;
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value))
      throw new Error("Unsafe monetary value from database");
    return BigInt(value);
  }
  if (!/^-?\d+$/.test(value)) throw new Error("Invalid monetary value from database");
  return BigInt(value);
}

/**
 * Converts paise to a JSON-safe integer for RPC arguments. Refuses values
 * outside Number's exact integer range rather than losing precision.
 */
export function paiseToRpc(paise: Paise): number {
  if (
    paise > BigInt(Number.MAX_SAFE_INTEGER) ||
    paise < BigInt(Number.MIN_SAFE_INTEGER)
  ) {
    throw new Error("Amount exceeds the exact integer range");
  }
  return Number(paise);
}

export function sumPaise(values: Iterable<Paise>): Paise {
  let total = 0n;
  for (const v of values) total += v;
  return total;
}
