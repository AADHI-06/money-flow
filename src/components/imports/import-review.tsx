"use client";

import Link from "next/link";
import { useActionState, useMemo, useState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { FormField } from "@/components/forms/form-field";
import { SubmitButton } from "@/components/forms/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScopeField } from "@/components/workspaces/scope-context";
import { useIdempotencyKey } from "@/components/accounts/use-idempotency-key";
import { formatPaise } from "@/lib/money/paise";
import { IDLE } from "@/modules/auth/form-state";
import {
  cancelImportAction,
  reverseImportAction,
  reviewImportAction,
} from "@/modules/imports/actions";
import { IMPORT_KIND_LABELS, type ImportRowKind } from "@/modules/imports/schemas";

export interface ReviewRow {
  rowNo: number;
  date: string | null;
  /** Signed paise as a string; negative = money out. */
  amount: string | null;
  description: string | null;
  status: "ready" | "duplicate" | "invalid";
  errors: string[];
  kind: ImportRowKind;
  include: boolean;
  categoryId: string | null;
  categoryNote: string | null;
  counterAccountId: string | null;
  duplicateHref: string | null;
  duplicateOfRow: number | null;
}

export interface Option {
  id: string;
  name: string;
}

type Choice = { choice: ImportRowKind; category: string; counter: string };

const SELECT =
  "h-8 w-full rounded-md border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

const STATUS_LABEL = {
  ready: "Ready",
  duplicate: "Possible duplicate",
  invalid: "Invalid",
};

/** Which kinds a row may become (mirrors private.import_choice_error). */
export function choicesFor(amount: bigint, isCard: boolean): ImportRowKind[] {
  if (isCard) return amount < 0n ? ["expense", "skip"] : ["transfer", "skip"];
  return amount < 0n ? ["expense", "transfer", "skip"] : ["income", "transfer", "skip"];
}

const filters = ["all", "import", "duplicate", "invalid"] as const;
type Filter = (typeof filters)[number];
const FILTER_LABEL: Record<Filter, string> = {
  all: "All rows",
  import: "To import",
  duplicate: "Possible duplicates",
  invalid: "Invalid",
};

/**
 * Step 3 (ADR 0008 §1): review every row, then import the chosen ones in one
 * all-or-nothing commit. Possible duplicates start as Skip.
 */
export function ImportReview({
  importId,
  rows,
  isCard,
  expenseCategories,
  incomeCategories,
  outAccounts,
  inAccounts,
}: {
  importId: string;
  rows: ReviewRow[];
  isCard: boolean;
  expenseCategories: Option[];
  incomeCategories: Option[];
  /** Other accounts money can go to (includes cards for a bank statement). */
  outAccounts: Option[];
  /** Other accounts money can come from. */
  inAccounts: Option[];
}) {
  const [state, formAction, pending] = useActionState(reviewImportAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const [filter, setFilter] = useState<Filter>("all");
  const [choices, setChoices] = useState<Record<number, Choice>>(() =>
    Object.fromEntries(
      rows.map((r) => [
        r.rowNo,
        {
          choice: r.include ? r.kind : "skip",
          category: r.categoryId ?? "",
          counter: r.counterAccountId ?? "",
        },
      ]),
    ),
  );
  const toImport = useMemo(
    () =>
      rows.filter((r) => r.status !== "invalid" && choices[r.rowNo]!.choice !== "skip")
        .length,
    [rows, choices],
  );
  const counts = {
    duplicate: rows.filter((r) => r.status === "duplicate").length,
    invalid: rows.filter((r) => r.status === "invalid").length,
  };
  const update = (rowNo: number, patch: Partial<Choice>) =>
    setChoices((prev) => ({ ...prev, [rowNo]: { ...prev[rowNo]!, ...patch } }));

  const visible = (r: ReviewRow) => {
    if (filter === "all") return true;
    if (filter === "import")
      return r.status !== "invalid" && choices[r.rowNo]!.choice !== "skip";
    return r.status === filter;
  };

  return (
    <form action={formAction} onSubmit={onSubmit} className="flex flex-col gap-4">
      <ScopeField />
      <input type="hidden" name="importId" value={importId} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <FormMessage state={state} />

      <div
        className="flex flex-wrap items-center gap-2"
        role="group"
        aria-label="Show rows"
      >
        {filters.map((f) => (
          <Button
            key={f}
            type="button"
            size="sm"
            variant={filter === f ? "default" : "outline"}
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
          >
            {FILTER_LABEL[f]}
            {f === "duplicate" ? ` (${counts.duplicate})` : ""}
            {f === "invalid" ? ` (${counts.invalid})` : ""}
            {f === "import" ? ` (${toImport})` : ""}
          </Button>
        ))}
      </div>

      <ol
        className="flex flex-col divide-y rounded-lg border"
        aria-label="Rows in the file"
      >
        {rows.map((r) => (
          <li
            key={r.rowNo}
            hidden={!visible(r)}
            className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between"
          >
            <RowSummary row={r} />
            {r.status === "invalid" ? null : (
              <RowChoices
                row={r}
                value={choices[r.rowNo]!}
                isCard={isCard}
                onChange={(patch) => update(r.rowNo, patch)}
                categories={
                  BigInt(r.amount ?? "0") < 0n ? expenseCategories : incomeCategories
                }
                accounts={
                  !isCard && BigInt(r.amount ?? "0") < 0n ? outAccounts : inAccounts
                }
              />
            )}
          </li>
        ))}
      </ol>

      <div className="sticky bottom-0 flex flex-col gap-2 border-t bg-background/95 py-3 backdrop-blur sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {toImport} of {rows.length} rows will be imported. Nothing is posted until you
          import, and if any row fails, nothing is posted.
        </p>
        <div className="flex gap-2">
          <Button
            type="submit"
            name="intent"
            value="save"
            variant="outline"
            disabled={pending}
          >
            Save choices
          </Button>
          <div className="min-w-52">
            <CommitButton pending={pending} count={toImport} />
          </div>
        </div>
      </div>
    </form>
  );
}

function CommitButton({ pending, count }: { pending: boolean; count: number }) {
  return (
    <Button
      type="submit"
      name="intent"
      value="commit"
      size="lg"
      className="h-9 w-full"
      disabled={pending || count === 0}
      aria-busy={pending}
    >
      {pending ? "Importing…" : `Import ${count} transaction${count === 1 ? "" : "s"}`}
    </Button>
  );
}

function RowSummary({ row }: { row: ReviewRow }) {
  const amount = row.amount === null ? null : BigInt(row.amount);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">Row {row.rowNo}</span>
        <Badge
          variant={
            row.status === "invalid"
              ? "destructive"
              : row.status === "duplicate"
                ? "outline"
                : "secondary"
          }
        >
          {STATUS_LABEL[row.status]}
        </Badge>
      </div>
      <p className="truncate font-medium">{row.description ?? "No description"}</p>
      <p className="text-muted-foreground">
        {row.date ?? "No date"}
        {amount !== null
          ? ` · ${amount < 0n ? "Out" : "In"} ${formatPaise(amount < 0n ? -amount : amount)}`
          : ""}
      </p>
      {row.errors.length > 0 ? (
        <p className="text-destructive">Rejected: {row.errors.join("; ")}.</p>
      ) : null}
      {row.status === "duplicate" ? (
        <p className="text-muted-foreground">
          {row.duplicateHref ? (
            <>
              Matches{" "}
              <Link href={row.duplicateHref} className="underline underline-offset-4">
                a transaction
              </Link>{" "}
              on the same day for the same amount.
            </>
          ) : (
            `Same date and amount as row ${row.duplicateOfRow}.`
          )}{" "}
          Choose a type to import it anyway.
        </p>
      ) : null}
      {row.categoryNote ? (
        <p className="text-muted-foreground">
          No category named “{row.categoryNote}”, so it starts uncategorised.
        </p>
      ) : null}
    </div>
  );
}

function RowChoices({
  row,
  value,
  isCard,
  onChange,
  categories,
  accounts,
}: {
  row: ReviewRow;
  value: Choice;
  isCard: boolean;
  onChange: (patch: Partial<Choice>) => void;
  categories: Option[];
  accounts: Option[];
}) {
  const amount = BigInt(row.amount ?? "0");
  const kinds = choicesFor(amount, isCard);
  const id = `row-${row.rowNo}`;
  const label = (k: ImportRowKind) =>
    k === "transfer" && isCard ? "Card payment" : IMPORT_KIND_LABELS[k];
  return (
    <div className="grid gap-2 sm:w-80">
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-choice`} className="text-xs font-medium">
          Row {row.rowNo}: import as
        </label>
        <select
          id={`${id}-choice`}
          name={`row_${row.rowNo}_choice`}
          className={SELECT}
          value={value.choice}
          onChange={(e) => onChange({ choice: e.target.value as ImportRowKind })}
        >
          {kinds.map((k) => (
            <option key={k} value={k}>
              {label(k)}
            </option>
          ))}
        </select>
      </div>
      {value.choice === "expense" || value.choice === "income" ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-category`} className="text-xs font-medium">
            Row {row.rowNo}: category
          </label>
          <select
            id={`${id}-category`}
            name={`row_${row.rowNo}_category`}
            className={SELECT}
            value={value.category}
            onChange={(e) => onChange({ category: e.target.value })}
          >
            <option value="">Uncategorised</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <input type="hidden" name={`row_${row.rowNo}_category`} value={value.category} />
      )}
      {value.choice === "transfer" ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-counter`} className="text-xs font-medium">
            Row {row.rowNo}:{" "}
            {isCard ? "paid from" : amount < 0n ? "to account" : "from account"}
          </label>
          <select
            id={`${id}-counter`}
            name={`row_${row.rowNo}_counter`}
            className={SELECT}
            value={value.counter}
            onChange={(e) => onChange({ counter: e.target.value })}
          >
            <option value="">Choose an account</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <input type="hidden" name={`row_${row.rowNo}_counter`} value="" />
      )}
    </div>
  );
}

export function CancelImportForm({ importId }: { importId: string }) {
  const [state, formAction, pending] = useActionState(cancelImportAction, IDLE);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <ScopeField />
      <input type="hidden" name="importId" value={importId} />
      <FormMessage state={state} />
      <Button type="submit" variant="ghost" disabled={pending} className="self-start">
        {pending ? "Cancelling…" : "Cancel this import"}
      </Button>
    </form>
  );
}

export function ReverseImportForm({
  importId,
  count,
}: {
  importId: string;
  count: number;
}) {
  const [state, formAction, pending] = useActionState(reverseImportAction, IDLE);
  const error = state.status === "error" ? state : null;
  return (
    <form action={formAction} className="flex flex-col gap-3 sm:max-w-md">
      <ScopeField />
      <input type="hidden" name="importId" value={importId} />
      <FormMessage state={state} />
      <FormField
        label="Reason"
        name="reason"
        maxLength={200}
        defaultValue={error?.values?.reason ?? ""}
        error={error?.fieldErrors?.reason}
        hint={`Reverses the ${count} imported transaction${count === 1 ? "" : "s"} still in place. History is kept.`}
      />
      <SubmitButton pending={pending} pendingLabel="Undoing…">
        Undo this import
      </SubmitButton>
    </form>
  );
}
