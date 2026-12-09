/*
 * CSV writing (ADR 0008 §7). Text cells that a spreadsheet would treat as a
 * formula (leading =, +, -, @, tab or carriage return) get a leading
 * apostrophe (docs/SECURITY.md §6). Amounts are written by the app and are
 * passed as `{ number }` cells so a negative amount stays a number.
 */

export type CsvCell = string | null | { number: string };

const FORMULA_START = /^[=+\-@\t\r]/;

export function escapeCell(cell: CsvCell): string {
  if (cell === null) return "";
  if (typeof cell === "object") {
    if (!/^-?\d+(\.\d+)?$/.test(cell.number)) throw new Error("invalid number cell");
    return cell.number;
  }
  const text = FORMULA_START.test(cell) ? `'${cell}` : cell;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Rows to CSV text: CRLF line endings, a UTF-8 BOM so spreadsheet apps read ₹ correctly. */
export function toCsv(rows: readonly (readonly CsvCell[])[]): string {
  return `﻿${rows.map((r) => r.map(escapeCell).join(",")).join("\r\n")}\r\n`;
}

/** Signed paise to a plain rupee number string: -12345n → "-123.45". */
export function paiseToCsvNumber(paise: bigint): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const whole = abs / 100n;
  const fraction = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}
