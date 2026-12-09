import { MAX_AMOUNT_PAISE, type Paise } from "@/lib/money/paise";

/*
 * Statement CSV normalisation (ADR 0008 §1). Pure functions: no I/O, no
 * floating point. Parsing the file itself lives in ./parse.ts. The database
 * checks every value again (create_import), so these rules decide what the
 * user sees in review, not what is trusted.
 */

export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_DATA_ROWS = 2000;
export const MAX_COLUMNS = 50;
export const MAX_CELL_LENGTH = 1000;
export const MAX_DESCRIPTION_LENGTH = 200;
export const MAX_CATEGORY_LENGTH = 60;

export const DATE_FORMATS = [
  "DD/MM/YYYY",
  "DD-MM-YYYY",
  "YYYY-MM-DD",
  "MM/DD/YYYY",
  "DD MMM YYYY",
] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

export const DATE_FORMAT_LABELS: Record<DateFormat, string> = {
  "DD/MM/YYYY": "DD/MM/YYYY (31/01/2026)",
  "DD-MM-YYYY": "DD-MM-YYYY (31-01-2026)",
  "YYYY-MM-DD": "YYYY-MM-DD (2026-01-31)",
  "MM/DD/YYYY": "MM/DD/YYYY (01/31/2026)",
  "DD MMM YYYY": "DD MMM YYYY (31 Jan 2026)",
};

export function isDateFormat(value: unknown): value is DateFormat {
  return typeof value === "string" && (DATE_FORMATS as readonly string[]).includes(value);
}

/** Which column holds what. Columns are zero-based indexes. */
export interface ColumnMapping {
  hasHeader: boolean;
  dateFormat: DateFormat;
  date: number;
  amountMode: "signed" | "split";
  /** signed mode: one amount column. */
  amount: number | null;
  /** signed mode: whether money out is written as negative (usual) or positive (many card statements). */
  outIs: "negative" | "positive";
  /** split mode: money out (debit / withdrawal) and money in (credit / deposit). */
  debit: number | null;
  credit: number | null;
  description: number | null;
  category: number | null;
}

/** A row as sent to public.create_import. */
export type NormalisedRow = {
  row_no: number;
  date: string | null;
  amount_paise: string | null;
  description: string | null;
  category: string | null;
  errors: string[];
};

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function isoDate(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 9999 || month < 1 || month > 12 || day < 1) return null;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > days) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Reads a date in the chosen format. Day/month separators may be "/", "-"
 * or "."; a trailing time ("10:15", "10:15:00 AM") is ignored. Never guesses
 * the format.
 */
export function parseStatementDate(input: string, format: DateFormat): string | null {
  const text = input
    .trim()
    .replace(/[T\s]+\d{1,2}:\d{2}(:\d{2})?(\s*[AaPp][Mm])?$/, "")
    .trim();
  if (!text) return null;

  if (format === "DD MMM YYYY") {
    const m = /^(\d{1,2})[\s\-/.]+([A-Za-z]{3,4})[\s\-/.,]+(\d{4})$/.exec(text);
    if (!m) return null;
    const month = MONTHS[m[2]!.toLowerCase()];
    return month ? isoDate(Number(m[3]), month, Number(m[1])) : null;
  }
  if (format === "YYYY-MM-DD") {
    const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
    return m ? isoDate(Number(m[1]), Number(m[2]), Number(m[3])) : null;
  }
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  if (!m) return null;
  const [a, b, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return format === "MM/DD/YYYY" ? isoDate(year, a, b) : isoDate(year, b, a);
}

export type AmountResult =
  { ok: true; paise: Paise | null } | { ok: false; error: string };

/**
 * Reads a statement amount into signed paise. Accepts Indian or plain
 * grouping ("1,23,456.78"), an optional ₹ / Rs / INR, a leading or trailing
 * minus, brackets for negatives and a trailing Dr (money out) or Cr (money
 * in). Blank cells give `paise: null`.
 */
export function parseStatementAmount(input: string): AmountResult {
  let text = input.trim().replace(/ /g, " ");
  if (!text || text === "-") return { ok: true, paise: null };

  let negative = false;
  const flip = () => {
    negative = !negative;
  };
  const drcr = /\s*\b(dr|cr)\.?$/i.exec(text);
  if (drcr) {
    if (drcr[1]!.toLowerCase() === "dr") flip();
    text = text.slice(0, drcr.index).trim();
  }
  if (/^\(.*\)$/.test(text)) {
    flip();
    text = text.slice(1, -1).trim();
  }
  if (text.startsWith("-")) {
    flip();
    text = text.slice(1).trim();
  } else if (text.startsWith("+")) {
    text = text.slice(1).trim();
  } else if (text.endsWith("-")) {
    flip();
    text = text.slice(0, -1).trim();
  }
  text = text.replace(/^(₹|rs\.?|inr)\s*/i, "").replace(/\s+/g, "");
  if (text.startsWith("-")) {
    flip();
    text = text.slice(1);
  }

  if (!/^(\d{1,3}(,\d{2,3})*|\d+)(\.\d+)?$/.test(text)) {
    return { ok: false, error: "the amount could not be read" };
  }
  const [whole = "0", fraction = ""] = text.replaceAll(",", "").split(".");
  if (fraction.length > 2) {
    if (/[^0]/.test(fraction.slice(2))) {
      return { ok: false, error: "the amount has more than 2 decimal places" };
    }
  }
  const paise = BigInt(whole) * 100n + BigInt(fraction.slice(0, 2).padEnd(2, "0"));
  if (paise > MAX_AMOUNT_PAISE) return { ok: false, error: "the amount is too large" };
  return { ok: true, paise: negative ? -paise : paise };
}

/** Strips control characters and collapses whitespace. */
export function cleanText(value: string | undefined, max: number): string | null {
  if (value === undefined) return null;

  const text = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text ? text.slice(0, max) : null;
}

const cell = (row: readonly string[], index: number | null) =>
  index === null ? undefined : row[index];

const abs = (p: Paise) => (p < 0n ? -p : p);

/** Turns raw CSV rows into rows for create_import. Row numbers count data rows from 1. */
export function normaliseRows(
  rows: readonly (readonly string[])[],
  mapping: ColumnMapping,
): NormalisedRow[] {
  const data = mapping.hasHeader ? rows.slice(1) : rows;
  return data.map((row, index) => {
    const errors: string[] = [];

    const rawDate = cell(row, mapping.date)?.trim() ?? "";
    let date: string | null = null;
    if (!rawDate) errors.push("the date is missing");
    else {
      date = parseStatementDate(rawDate, mapping.dateFormat);
      if (!date) errors.push(`the date does not match ${mapping.dateFormat}`);
    }

    let paise: Paise | null = null;
    if (mapping.amountMode === "signed") {
      const result = parseStatementAmount(cell(row, mapping.amount) ?? "");
      if (!result.ok) errors.push(result.error);
      else if (result.paise === null) errors.push("the amount is missing");
      else paise = mapping.outIs === "positive" ? -result.paise : result.paise;
    } else {
      const out = parseStatementAmount(cell(row, mapping.debit) ?? "");
      const inn = parseStatementAmount(cell(row, mapping.credit) ?? "");
      if (!out.ok) errors.push(`money out: ${out.error}`);
      if (!inn.ok) errors.push(`money in: ${inn.error}`);
      if (out.ok && inn.ok) {
        const o = out.paise ?? 0n;
        const i = inn.paise ?? 0n;
        if (o !== 0n && i !== 0n) errors.push("both money out and money in are filled");
        else if (o === 0n && i === 0n) errors.push("the amount is missing");
        // The column says the direction; a stray sign inside it is ignored.
        else paise = o !== 0n ? -abs(o) : abs(i);
      }
    }
    if (paise === 0n) {
      errors.push("the amount is zero");
      paise = null;
    }

    return {
      row_no: index + 1,
      date: errors.length ? null : date,
      amount_paise: errors.length || paise === null ? null : paise.toString(),
      description: cleanText(cell(row, mapping.description), MAX_DESCRIPTION_LENGTH),
      category: cleanText(cell(row, mapping.category), MAX_CATEGORY_LENGTH),
      errors: errors.slice(0, 5),
    };
  });
}

const HINTS: Record<
  "date" | "amount" | "debit" | "credit" | "description" | "category",
  RegExp
> = {
  date: /^(txn |transaction |value |posting |tran )?date$|^date\b/i,
  amount: /^(amount|amt|transaction amount|txn amount)(\s*\(.*\))?$/i,
  debit:
    /^(debit|withdrawal|withdrawals|withdrawal amt\.?|dr|debit amount|money out|paid out)(\s*\(.*\))?$/i,
  credit:
    /^(credit|deposit|deposits|deposit amt\.?|cr|credit amount|money in|paid in)(\s*\(.*\))?$/i,
  description:
    /^(description|narration|particulars|details|remarks|transaction details|merchant|payee)$/i,
  category: /^category$/i,
};

/** Suggests a mapping from header names. Returns null fields where nothing fits. */
export function suggestMapping(headers: readonly string[]): ColumnMapping {
  const find = (re: RegExp) => {
    const i = headers.findIndex((h) => re.test(h.trim()));
    return i === -1 ? null : i;
  };
  const debit = find(HINTS.debit);
  const credit = find(HINTS.credit);
  const amount = find(HINTS.amount);
  const split = amount === null && debit !== null && credit !== null;
  return {
    hasHeader: true,
    dateFormat: "DD/MM/YYYY",
    date: find(HINTS.date) ?? 0,
    amountMode: split ? "split" : "signed",
    amount: split ? null : (amount ?? null),
    outIs: "negative",
    debit: split ? debit : null,
    credit: split ? credit : null,
    description: find(HINTS.description),
    category: find(HINTS.category),
  };
}

/** Checks that a mapping names distinct, existing columns. Returns field errors. */
export function mappingErrors(
  mapping: ColumnMapping,
  columnCount: number,
): Partial<Record<keyof ColumnMapping, string>> {
  const errors: Partial<Record<keyof ColumnMapping, string>> = {};
  const inRange = (i: number | null) => i === null || (i >= 0 && i < columnCount);
  const used = new Map<number, keyof ColumnMapping>();
  const claim = (field: keyof ColumnMapping, i: number | null) => {
    if (i === null) return;
    if (!inRange(i)) errors[field] = "Choose a column from the file.";
    else if (used.has(i)) errors[field] = "Each column can only be used once.";
    else used.set(i, field);
  };
  claim("date", mapping.date);
  if (mapping.amountMode === "signed") {
    if (mapping.amount === null) errors.amount = "Choose the amount column.";
    claim("amount", mapping.amount);
  } else {
    if (mapping.debit === null) errors.debit = "Choose the money out column.";
    if (mapping.credit === null) errors.credit = "Choose the money in column.";
    claim("debit", mapping.debit);
    claim("credit", mapping.credit);
  }
  claim("description", mapping.description);
  claim("category", mapping.category);
  return errors;
}
