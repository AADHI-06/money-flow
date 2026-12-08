/**
 * Calendar-month helpers on ISO date strings (YYYY-MM-DD). Pure string/int
 * arithmetic: no timezone conversion, because effective dates are calendar
 * dates already chosen in the user's timezone.
 */

function parts(iso: string): { y: number; m: number } {
  const [y, m] = iso.split("-").map(Number);
  if (!y || !m) throw new Error(`Invalid ISO date: ${iso}`);
  return { y, m };
}

function format(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function monthStart(iso: string): string {
  const { y, m } = parts(iso);
  return format(y, m, 1);
}

export function monthEnd(iso: string): string {
  const { y, m } = parts(iso);
  return format(y, m, daysInMonth(y, m));
}

export function addMonths(iso: string, n: number): string {
  const { y, m } = parts(iso);
  const index = y * 12 + (m - 1) + n;
  return format(Math.floor(index / 12), (index % 12) + 1, 1);
}

/** First days of the last `n` months, oldest first, ending with `today`'s month. */
export function lastNMonths(today: string, n: number): string[] {
  const start = monthStart(today);
  return Array.from({ length: n }, (_, i) => addMonths(start, i - (n - 1)));
}

export function monthLabel(iso: string, style: "short" | "long" = "short"): string {
  const { y, m } = parts(iso);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", {
    month: style,
    year: style === "long" ? "numeric" : "2-digit",
    timeZone: "UTC",
  });
}
