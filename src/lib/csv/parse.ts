import "server-only";

import { createHash } from "node:crypto";

import Papa from "papaparse";

import {
  MAX_CELL_LENGTH,
  MAX_COLUMNS,
  MAX_DATA_ROWS,
  MAX_FILE_BYTES,
  type NormalisedRow,
} from "./statement";

/*
 * Server-side CSV reading (ADR 0008 Q1 (a), Q2 (a)). The file is untrusted:
 * size, encoding, row and column counts are checked before anything else
 * looks at it, and nothing in it is ever executed or evaluated.
 */

export type ReadResult =
  { ok: true; rows: string[][]; columnCount: number } | { ok: false; error: string };

const ACCEPTED_TYPES = new Set([
  "",
  "text/csv",
  "text/plain",
  "application/csv",
  "application/vnd.ms-excel",
  "text/comma-separated-values",
  "text/x-csv",
]);

/** Checks the file's name, type and size before reading it. */
export function checkFile(file: {
  name: string;
  size: number;
  type: string;
}): string | null {
  if (!/\.csv$/i.test(file.name)) return "Choose a .csv file.";
  if (!ACCEPTED_TYPES.has(file.type.toLowerCase()))
    return "This doesn't look like a CSV file.";
  if (file.size === 0) return "The file is empty.";
  if (file.size > MAX_FILE_BYTES) return "The file is larger than 1 MB.";
  return null;
}

/** Decodes UTF-8 (a BOM is accepted). Refuses invalid UTF-8 and binary content. */
export function decodeCsv(
  bytes: Uint8Array,
): { ok: true; text: string } | { ok: false; error: string } {
  if (bytes.byteLength > MAX_FILE_BYTES)
    return { ok: false, error: "The file is larger than 1 MB." };
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return {
      ok: false,
      error: "The file isn't UTF-8 text. Save it as CSV (UTF-8) and try again.",
    };
  }
  if (text.includes("\u0000")) {
    return { ok: false, error: "This doesn't look like a CSV file." };
  }
  return { ok: true, text };
}

/** Parses CSV text into rows of cells, with limits. */
export function readCsv(text: string): ReadResult {
  const result = Papa.parse<string[]>(text, {
    header: false,
    skipEmptyLines: "greedy",
    delimitersToGuess: [",", ";", "\t", "|"],
    dynamicTyping: false,
    preview: MAX_DATA_ROWS + 2,
  });
  const fatal = result.errors.find((e) => e.type === "Quotes");
  if (fatal) {
    return { ok: false, error: `Row ${(fatal.row ?? 0) + 1} has an unclosed quote.` };
  }
  const rows = result.data;
  if (rows.length === 0) return { ok: false, error: "The file has no rows." };
  if (rows.length > MAX_DATA_ROWS + 1) {
    return {
      ok: false,
      error: `The file has more than ${MAX_DATA_ROWS} rows. Split it and import each part.`,
    };
  }
  let columnCount = 0;
  for (const row of rows) {
    if (row.length > MAX_COLUMNS)
      return { ok: false, error: `The file has more than ${MAX_COLUMNS} columns.` };
    columnCount = Math.max(columnCount, row.length);
    for (let i = 0; i < row.length; i++) {
      if (row[i]!.length > MAX_CELL_LENGTH) row[i] = row[i]!.slice(0, MAX_CELL_LENGTH);
    }
  }
  return { ok: true, rows, columnCount };
}

/** Reads an uploaded file end to end. */
export async function readCsvFile(file: File): Promise<ReadResult> {
  const problem = checkFile(file);
  if (problem) return { ok: false, error: problem };
  const decoded = decodeCsv(new Uint8Array(await file.arrayBuffer()));
  if (!decoded.ok) return decoded;
  return readCsv(decoded.text);
}

/** SHA-256 over the normalised rows, to spot a file imported before. */
export function fingerprintRows(rows: readonly NormalisedRow[]): string {
  const hash = createHash("sha256");
  for (const r of rows) {
    hash.update(JSON.stringify([r.date, r.amount_paise, r.description]));
    hash.update("\n");
  }
  return hash.digest("hex");
}

/** Keeps only a safe, short file name for display. */
export function safeFileName(name: string): string {
  const base = name
    .replace(/^.*[\\/]/, "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  return (base || "statement.csv").slice(0, 120);
}
