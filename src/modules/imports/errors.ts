/*
 * Database messages from the import functions that are safe to show
 * (ADR 0008). Row-level failures arrive as "row N: <reason>"; only reasons
 * listed here are shown, anything else becomes a generic message.
 */

const WHOLE: [RegExp, string][] = [
  [/not authorized for this workspace/, "Only owners and admins can import here."],
  [/this import can no longer be changed/, "This import can no longer be changed."],
  [
    /this import has already been imported or cancelled/,
    "This import has already been imported or cancelled.",
  ],
  [/choose at least one row to import/, "Choose at least one row to import."],
  [/only an imported batch can be reversed/, "Only an imported file can be undone."],
  [
    /only an import that has not been imported yet can be cancelled/,
    "This import has already been imported. Undo it instead.",
  ],
  [/import not found in this workspace/, "This import was not found."],
  [
    /statement account must be one of/,
    "Choose a bank, cash, other asset or credit card account.",
  ],
  [
    /statement account (is archived|not found)/,
    "That account is archived or was not found.",
  ],
  [/an import needs 1 to 2000 rows/, "A file can have 1 to 2,000 rows."],
  [/a reason is required/, "Give a reason."],
];

const ROW_REASONS: RegExp[] = [
  /money coming in cannot be an expense/,
  /cannot be income/,
  /a card purchase is an expense, not a transfer/,
  /only a transfer has another account/,
  /choose an active (expense|income) category/,
  /a transfer has no category/,
  /choose the other account for this transfer/,
  /the other account must be a different account/,
  /the other account was not found or is archived/,
  /a card payment must come from/,
  /money can only (come in from|go to)/,
  /account (not found in this workspace|is archived|not found or archived)/,
  /reverse the refunds of this transaction first/,
  /row \d+ is invalid and cannot be imported/,
  /is not in this import/,
];

const sentence = (s: string) =>
  `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? "" : "."}`;

export function friendlyImportError(message: string): string | null {
  for (const [re, text] of WHOLE) if (re.test(message)) return text;
  const row = /^row (\d+): (.+)$/s.exec(message);
  if (row) {
    const reason = row[2]!;
    return ROW_REASONS.some((re) => re.test(reason))
      ? `Row ${row[1]}: ${sentence(reason)}`
      : `Row ${row[1]} couldn't be imported. Check it and try again.`;
  }
  if (ROW_REASONS.some((re) => re.test(message))) return sentence(message);
  return null;
}
