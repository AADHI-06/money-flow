import { addMonths, monthEnd, monthLabel, monthStart } from "@/lib/dates/months";
import { formatPaise, type Paise } from "@/lib/money/paise";

/*
 * Analytics periods and roll-ups (ADR 0009 §2). Pure string and integer
 * arithmetic on ISO dates (calendar dates already in the user's timezone)
 * and bigint paise.
 */

export const RANGE_PRESETS = [
  "this_month",
  "last_month",
  "this_fy",
  "last_12_months",
  "custom",
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export const RANGE_LABELS: Record<RangePreset, string> = {
  this_month: "This month",
  last_month: "Last month",
  this_fy: "This financial year",
  last_12_months: "Last 12 months",
  custom: "Custom dates",
};

export const BUCKETS = ["day", "week", "month", "year"] as const;
export type Bucket = (typeof BUCKETS)[number];

export const BUCKET_LABELS: Record<Bucket, string> = {
  day: "Day",
  week: "Week",
  month: "Month",
  year: "Year",
};

/** The database refuses more groups than this. */
export const MAX_BUCKETS = 400;
/** Longest custom range: 20 years (net worth is monthly, at most 240 points). */
export const MAX_RANGE_DAYS = 7305;

const DAY = 86_400_000;

function toMs(iso: string): number {
  return Date.parse(`${iso}T00:00:00Z`);
}

function fromMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(iso: string, n: number): string {
  return fromMs(toMs(iso) + n * DAY);
}

/** Days from `from` to `to`, both included. */
export function daysBetween(from: string, to: string): number {
  return Math.round((toMs(to) - toMs(from)) / DAY) + 1;
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = toMs(value);
  return !Number.isNaN(ms) && fromMs(ms) === value && value >= "1900-01-01";
}

/** Start of the bucket containing `iso`. Weeks start on Monday, as in PostgreSQL. */
export function bucketStart(iso: string, bucket: Bucket): string {
  switch (bucket) {
    case "day":
      return iso;
    case "week": {
      const weekday = (new Date(toMs(iso)).getUTCDay() + 6) % 7; // Monday = 0
      return addDays(iso, -weekday);
    }
    case "month":
      return monthStart(iso);
    case "year":
      return `${iso.slice(0, 4)}-01-01`;
  }
}

export function nextBucket(iso: string, bucket: Bucket): string {
  switch (bucket) {
    case "day":
      return addDays(iso, 1);
    case "week":
      return addDays(iso, 7);
    case "month":
      return addMonths(iso, 1);
    case "year":
      return `${Number(iso.slice(0, 4)) + 1}-01-01`;
  }
}

/** How many groups the database will return for this range. */
export function bucketCount(from: string, to: string, bucket: Bucket): number {
  const a = bucketStart(from, bucket);
  const b = bucketStart(to, bucket);
  switch (bucket) {
    case "day":
      return daysBetween(a, b);
    case "week":
      return (daysBetween(a, b) - 1) / 7 + 1;
    case "month":
      return (
        (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 +
        Number(b.slice(5, 7)) -
        Number(a.slice(5, 7)) +
        1
      );
    case "year":
      return Number(b.slice(0, 4)) - Number(a.slice(0, 4)) + 1;
  }
}

/** A sensible grouping for a range of this length. */
export function defaultBucket(from: string, to: string): Bucket {
  const days = daysBetween(from, to);
  if (days <= 31) return "day";
  if (days <= 186) return "week";
  if (days <= 3 * 366) return "month";
  return "year";
}

/** The requested grouping, made coarser if it would give too many groups. */
export function fitBucket(from: string, to: string, requested: Bucket): Bucket {
  for (const b of BUCKETS.slice(BUCKETS.indexOf(requested))) {
    if (bucketCount(from, to, b) <= MAX_BUCKETS) return b;
  }
  return "year";
}

/** Indian financial year (April–March) containing `iso`: its first day. */
export function financialYearStart(iso: string): string {
  const y = Number(iso.slice(0, 4));
  return Number(iso.slice(5, 7)) >= 4 ? `${y}-04-01` : `${y - 1}-04-01`;
}

export interface Period {
  from: string;
  to: string;
}

export interface ResolvedRange extends Period {
  preset: RangePreset;
  bucket: Bucket;
  /** True when the requested grouping was too fine and was made coarser. */
  coarsened: boolean;
  label: string;
}

export type RangeInput = {
  range?: string;
  from?: string;
  to?: string;
  group?: string;
};

/**
 * Reads the analytics query string. Anything invalid falls back to this
 * month, so a hand-edited URL never errors. `error` explains a refused
 * custom range.
 */
export function resolveRange(
  input: RangeInput,
  today: string,
): ResolvedRange & { error?: string } {
  const preset = (RANGE_PRESETS as readonly string[]).includes(input.range ?? "")
    ? (input.range as RangePreset)
    : "this_month";
  let period: Period;
  let error: string | undefined;
  switch (preset) {
    case "this_month":
      period = { from: monthStart(today), to: monthEnd(today) };
      break;
    case "last_month": {
      const start = addMonths(monthStart(today), -1);
      period = { from: start, to: monthEnd(start) };
      break;
    }
    case "this_fy": {
      const start = financialYearStart(today);
      period = { from: start, to: monthEnd(addMonths(start, 11)) };
      break;
    }
    case "last_12_months":
      period = { from: addMonths(monthStart(today), -11), to: monthEnd(today) };
      break;
    case "custom":
      if (!isIsoDate(input.from) || !isIsoDate(input.to)) {
        error = "Choose a start and end date.";
      } else if (input.from > input.to) {
        error = "The start date must be on or before the end date.";
      } else if (daysBetween(input.from, input.to) > MAX_RANGE_DAYS) {
        error = "Choose a range of at most 20 years.";
      }
      period = error
        ? { from: monthStart(today), to: monthEnd(today) }
        : { from: input.from as string, to: input.to as string };
      break;
  }
  const requested = (BUCKETS as readonly string[]).includes(input.group ?? "")
    ? (input.group as Bucket)
    : defaultBucket(period.from, period.to);
  const bucket = fitBucket(period.from, period.to, requested);
  return {
    ...period,
    preset: error ? "this_month" : preset,
    bucket,
    coarsened: bucket !== requested,
    label: periodLabel(period),
    ...(error ? { error } : {}),
  };
}

function isWholeMonths({ from, to }: Period): boolean {
  return from === monthStart(from) && to === monthEnd(to);
}

export function formatIsoDate(iso: string): string {
  return new Date(toMs(iso)).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "Oct 2026", "Apr 2026 – Mar 2027" or "3 Oct 2026 – 9 Oct 2026". */
export function periodLabel(p: Period): string {
  if (isWholeMonths(p)) {
    const a = monthLabel(p.from, "long");
    const b = monthLabel(p.to, "long");
    return a === b ? a : `${a} – ${b}`;
  }
  return p.from === p.to
    ? formatIsoDate(p.from)
    : `${formatIsoDate(p.from)} – ${formatIsoDate(p.to)}`;
}

/** The period of the same length just before (whole months stay whole months). */
export function previousPeriod(p: Period): Period {
  if (isWholeMonths(p)) {
    const months = bucketCount(p.from, p.to, "month");
    const from = addMonths(p.from, -months);
    return { from, to: monthEnd(addMonths(from, months - 1)) };
  }
  const to = addDays(p.from, -1);
  return { from: addDays(to, -(daysBetween(p.from, p.to) - 1)), to };
}

function minusYear(iso: string): string {
  const y = Number(iso.slice(0, 4)) - 1;
  const md = iso.slice(5);
  return md === "02-29" ? `${y}-02-28` : `${y}-${md}`;
}

/** The same dates a year earlier (29 February becomes the 28th). */
export function samePeriodLastYear(p: Period): Period {
  if (isWholeMonths(p)) {
    return {
      from: addMonths(p.from, -12),
      to: monthEnd(addMonths(monthStart(p.to), -12)),
    };
  }
  return { from: minusYear(p.from), to: minusYear(p.to) };
}

/**
 * Net worth is shown month by month. A range shorter than a year shows the
 * 12 months ending with it, so there is a trend to see.
 */
export function netWorthPeriod(p: Period): Period {
  const earliest = addMonths(monthStart(p.to), -11);
  return { from: p.from < earliest ? monthStart(p.from) : earliest, to: p.to };
}

/** "₹4,200.00 more than Sep 2026", "₹0.00 change from …", for screen readers too. */
export function compareText(current: Paise, previous: Paise, label: string): string {
  const diff = current - previous;
  if (diff === 0n) return `Same as ${label}`;
  return `${formatPaise(diff < 0n ? -diff : diff)} ${diff > 0n ? "more" : "less"} than ${label}`;
}

export interface FlowRow {
  bucketStart: string;
  incomePaise: Paise;
  expensePaise: Paise;
  investmentGainPaise: Paise;
}

export interface FlowTotals {
  incomePaise: Paise;
  expensePaise: Paise;
  /** Income − consumption expenses (ADR 0009 Q4). */
  cashFlowPaise: Paise;
  investmentGainPaise: Paise;
}

export function flowTotals(rows: readonly FlowRow[]): FlowTotals {
  let income = 0n;
  let expense = 0n;
  let gain = 0n;
  for (const r of rows) {
    income += r.incomePaise;
    expense += r.expensePaise;
    gain += r.investmentGainPaise;
  }
  return {
    incomePaise: income,
    expensePaise: expense,
    cashFlowPaise: income - expense,
    investmentGainPaise: gain,
  };
}

/** Label for a group on charts and tables. */
export function bucketLabel(start: string, bucket: Bucket): string {
  switch (bucket) {
    case "day":
      return formatIsoDate(start);
    case "week":
      return `Week of ${formatIsoDate(start)}`;
    case "month":
      return monthLabel(start, "long");
    case "year":
      return start.slice(0, 4);
  }
}

export interface CategoryAmount {
  kind: "income" | "expense";
  categoryId: string | null;
  amountPaise: Paise;
}

export interface CategoryInfo {
  id: string;
  name: string;
  parentId: string | null;
}

export interface CategoryGroup {
  /** Null for uncategorised entries. */
  id: string | null;
  name: string;
  totalPaise: Paise;
  /** Subcategories; anything recorded on the main category itself is the rest of the total. */
  children: { id: string; name: string; amountPaise: Paise }[];
}

/**
 * Rolls subcategories into their main category (ADR 0009 §2), largest
 * first. A category whose parent is unknown stands on its own.
 */
export function rollupCategories(
  rows: readonly CategoryAmount[],
  categories: readonly CategoryInfo[],
  kind: "income" | "expense",
): CategoryGroup[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const groups = new Map<string, CategoryGroup>();
  for (const r of rows) {
    if (r.kind !== kind || r.amountPaise === 0n) continue;
    const cat = r.categoryId ? byId.get(r.categoryId) : undefined;
    const parent = cat?.parentId ? byId.get(cat.parentId) : undefined;
    const top = parent ?? cat;
    // Unknown categories share one "Other" group, apart from uncategorised.
    const key = top?.id ?? (r.categoryId ? "other" : "none");
    let g = groups.get(key);
    if (!g) {
      g = {
        id: top?.id ?? null,
        name: top?.name ?? (r.categoryId ? "Other" : "Uncategorised"),
        totalPaise: 0n,
        children: [],
      };
      groups.set(key, g);
    }
    g.totalPaise += r.amountPaise;
    if (cat && parent)
      g.children.push({ id: cat.id, name: cat.name, amountPaise: r.amountPaise });
  }
  const list = [...groups.values()];
  for (const g of list)
    g.children.sort((a, b) => (a.amountPaise < b.amountPaise ? 1 : -1));
  return list.sort((a, b) =>
    a.totalPaise === b.totalPaise
      ? a.name.localeCompare(b.name)
      : a.totalPaise < b.totalPaise
        ? 1
        : -1,
  );
}

export interface NetWorthPoint {
  monthEnd: string;
  bankPaise: Paise;
  cashPaise: Paise;
  investmentsPaise: Paise;
  otherAssetsPaise: Paise;
  liabilitiesPaise: Paise;
  netWorthPaise: Paise;
  investmentsMarketPaise: Paise;
  netWorthMarketPaise: Paise;
}
