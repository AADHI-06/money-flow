import { z } from "zod";

import { type ColumnMapping, DATE_FORMATS, type DateFormat } from "@/lib/csv/statement";

/*
 * Form parsing for the import wizard (ADR 0008 §1). Everything here comes
 * from the browser and is re-checked by the database functions.
 */

export const IMPORT_ROW_KINDS = ["expense", "income", "transfer", "skip"] as const;
export type ImportRowKind = (typeof IMPORT_ROW_KINDS)[number];

export const IMPORT_KIND_LABELS: Record<ImportRowKind, string> = {
  expense: "Expense",
  income: "Income",
  transfer: "Transfer",
  skip: "Skip",
};

const columnIndex = z
  .string()
  .regex(/^\d{1,2}$/)
  .transform(Number)
  .or(z.literal("").transform(() => null));

const mappingSchema = z.object({
  hasHeader: z.boolean(),
  dateFormat: z.enum(DATE_FORMATS),
  date: z
    .string()
    .regex(/^\d{1,2}$/, "Choose the date column.")
    .transform(Number),
  amountMode: z.enum(["signed", "split"]),
  amount: columnIndex,
  outIs: z.enum(["negative", "positive"]),
  debit: columnIndex,
  credit: columnIndex,
  description: columnIndex,
  category: columnIndex,
});

export const MAPPING_FIELDS = [
  "dateFormat",
  "date",
  "amountMode",
  "amount",
  "outIs",
  "debit",
  "credit",
  "description",
  "category",
] as const;

const str = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : "";
};

/** Reads the column mapping fields of the wizard form. */
export function readMapping(
  formData: FormData,
): { ok: true; mapping: ColumnMapping } | { ok: false; errors: Record<string, string> } {
  const raw: Record<string, unknown> = { hasHeader: formData.get("hasHeader") === "on" };
  for (const f of MAPPING_FIELDS) raw[f] = str(formData, f);
  const parsed = mappingSchema.safeParse(raw);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "mapping");
      errors[key] ??=
        key === "date" ? "Choose the date column." : "Choose a valid option.";
    }
    return { ok: false, errors };
  }
  return { ok: true, mapping: parsed.data };
}

/** Mapping saved per account (account_import_mappings), with the header names it was made for. */
export const savedMappingSchema = z.object({
  hasHeader: z.boolean(),
  dateFormat: z.enum(DATE_FORMATS),
  date: z.number().int().min(0).max(49),
  amountMode: z.enum(["signed", "split"]),
  amount: z.number().int().min(0).max(49).nullable(),
  outIs: z.enum(["negative", "positive"]),
  debit: z.number().int().min(0).max(49).nullable(),
  credit: z.number().int().min(0).max(49).nullable(),
  description: z.number().int().min(0).max(49).nullable(),
  category: z.number().int().min(0).max(49).nullable(),
  headers: z.array(z.string().max(100)).max(50),
});
export type SavedMapping = z.infer<typeof savedMappingSchema>;

export function isDateFormatValue(v: string): v is DateFormat {
  return (DATE_FORMATS as readonly string[]).includes(v);
}

const uuidOrEmpty = z.uuid().or(z.literal("").transform(() => null));

/** One row's review choice from the review form. */
export const reviewChoiceSchema = z.object({
  choice: z.enum(IMPORT_ROW_KINDS),
  category: uuidOrEmpty,
  counter: uuidOrEmpty,
});

export type ReviewChange = {
  row_no: number;
  kind: ImportRowKind;
  include: boolean;
  category_id: string | null;
  counter_account_id: string | null;
};

/**
 * Turns the review form into update_import_rows changes. "Skip" keeps an
 * expense or income row's kind and category, so un-skipping it later needs
 * no re-entry; a skipped transfer forgets its other account.
 */
export function readReviewChanges(
  formData: FormData,
  rows: readonly { rowNo: number; kind: ImportRowKind; status: string }[],
): { ok: true; changes: ReviewChange[] } | { ok: false; error: string } {
  const changes: ReviewChange[] = [];
  for (const row of rows) {
    if (row.status === "invalid") continue;
    const parsed = reviewChoiceSchema.safeParse({
      choice: str(formData, `row_${row.rowNo}_choice`),
      category: str(formData, `row_${row.rowNo}_category`),
      counter: str(formData, `row_${row.rowNo}_counter`),
    });
    if (!parsed.success)
      return { ok: false, error: `Row ${row.rowNo}: choose a valid option.` };
    const { choice, category, counter } = parsed.data;
    if (choice === "skip") {
      const keep = row.kind === "expense" || row.kind === "income";
      changes.push({
        row_no: row.rowNo,
        kind: keep ? row.kind : "skip",
        include: false,
        category_id: keep ? category : null,
        counter_account_id: null,
      });
    } else {
      changes.push({
        row_no: row.rowNo,
        kind: choice,
        include: true,
        category_id: choice === "transfer" ? null : category,
        counter_account_id: choice === "transfer" ? counter : null,
      });
    }
  }
  return { ok: true, changes };
}

export const reverseImportSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, "Give a reason, for example “wrong file”.")
    .max(200, "Use at most 200 characters."),
});
