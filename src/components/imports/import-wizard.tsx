"use client";

import { FileUp } from "lucide-react";
import { type FormEvent, startTransition, useActionState, useRef, useState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { SelectField } from "@/components/forms/select-field";
import { SubmitButton } from "@/components/forms/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useScope } from "@/components/workspaces/scope-context";
import {
  type ColumnMapping,
  DATE_FORMAT_LABELS,
  DATE_FORMATS,
  type DateFormat,
} from "@/lib/csv/statement";
import { IDLE } from "@/modules/auth/form-state";
import {
  createImportAction,
  previewCsvAction,
  type PreviewState,
} from "@/modules/imports/actions";

export interface ImportAccountOption {
  id: string;
  name: string;
  typeLabel: string;
  isCard: boolean;
}

const PREVIEW_IDLE: PreviewState = { status: "idle" };

/**
 * Steps 1 and 2 of the import (ADR 0008 §1): choose the account and file,
 * then map columns. The file stays in the browser between the steps and is
 * read again on the server when the batch is created; it is never stored.
 * Submissions are dispatched by hand so React doesn't clear the file input.
 */
export function ImportWizard({
  accounts,
  defaultAccountId,
}: {
  accounts: ImportAccountOption[];
  defaultAccountId?: string;
}) {
  const { workspaceId } = useScope();
  const [preview, dispatchPreview, previewPending] = useActionState(
    previewCsvAction,
    PREVIEW_IDLE,
  );
  const [created, dispatchCreate, createPending] = useActionState(
    createImportAction,
    IDLE,
  );
  const [accountId, setAccountId] = useState(defaultAccountId ?? "");
  const [stale, setStale] = useState(false);
  const keyRef = useRef<string | null>(null);

  const ready = preview.status === "ready" && !stale ? preview : null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (workspaceId) data.set("workspaceId", workspaceId);
    if (!ready) {
      keyRef.current = null;
      setStale(false);
      startTransition(() => dispatchPreview(data));
      return;
    }
    keyRef.current ??= crypto.randomUUID();
    data.set("idempotencyKey", keyRef.current);
    startTransition(() => dispatchCreate(data));
  }

  const changed = () => {
    if (preview.status === "ready") setStale(true);
  };
  const previewErrors = preview.status === "error" ? preview.fieldErrors : undefined;
  const account = accounts.find((a) => a.id === accountId);

  return (
    <form onSubmit={submit} className="flex flex-col gap-6" noValidate>
      {preview.status === "error" && preview.message ? (
        <FormMessage state={{ status: "error", message: preview.message }} />
      ) : null}
      <FormMessage state={created} />

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-sm font-semibold">1. Statement</legend>
        <SelectField
          label="Account"
          name="accountId"
          value={accountId}
          onChange={(e) => {
            setAccountId(e.target.value);
            changed();
          }}
          error={previewErrors?.accountId}
          hint="The bank, cash or credit card account the statement is for."
        >
          <option value="">Choose an account</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.typeLabel})
            </option>
          ))}
        </SelectField>
        <FileInput error={previewErrors?.file} onChange={changed} />
      </fieldset>

      {ready ? (
        <MappingFields
          key={JSON.stringify(ready.mapping) + ready.lineCount}
          preview={ready}
          isCard={account?.isCard ?? false}
          errors={created.status === "error" ? created.fieldErrors : undefined}
        />
      ) : null}

      <div className="sm:max-w-xs">
        {ready ? (
          <SubmitButton pending={createPending} pendingLabel="Reading rows…">
            Continue to review
          </SubmitButton>
        ) : (
          <SubmitButton pending={previewPending} pendingLabel="Reading file…">
            Next: match columns
          </SubmitButton>
        )}
      </div>
    </form>
  );
}

function FileInput({ error, onChange }: { error?: string; onChange: () => void }) {
  const hintId = "csv-file-hint";
  const errorId = "csv-file-error";
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="csv-file">CSV file</Label>
      <input
        id="csv-file"
        name="file"
        type="file"
        accept=".csv,text/csv"
        onChange={onChange}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, error ? errorId : null].filter(Boolean).join(" ")}
        className="text-sm file:mr-3 file:rounded-md file:border file:border-input file:bg-transparent file:px-3 file:py-1.5 file:text-sm file:font-medium"
      />
      <p id={hintId} className="text-xs text-muted-foreground">
        <FileUp className="mr-1 inline size-3.5" aria-hidden />
        UTF-8 CSV, up to 1 MB and 2,000 rows. Only the rows are kept; the file itself is
        never stored.
      </p>
      {error ? (
        <p id={errorId} className="text-xs font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type Ready = Extract<PreviewState, { status: "ready" }>;

function MappingFields({
  preview,
  isCard,
  errors,
}: {
  preview: Ready;
  isCard: boolean;
  errors?: Partial<Record<string, string>>;
}) {
  const [m, setM] = useState<ColumnMapping>(preview.mapping);
  const set = <K extends keyof ColumnMapping>(k: K, v: ColumnMapping[K]) =>
    setM((prev) => ({ ...prev, [k]: v }));
  const col = (v: number | null) => (v === null ? "" : String(v));
  const parseCol = (v: string) => (v === "" ? null : Number(v));
  const columns = preview.headers.map((h, i) => ({
    value: String(i),
    label: m.hasHeader ? h : `Column ${i + 1}`,
  }));
  const options = (optional: boolean) => (
    <>
      <option value="">{optional ? "Not in this file" : "Choose a column"}</option>
      {columns.map((c) => (
        <option key={c.value} value={c.value}>
          {c.label}
        </option>
      ))}
    </>
  );
  const dataRows = preview.lineCount - (m.hasHeader ? 1 : 0);
  const sample = m.hasHeader ? preview.sample.slice(1) : preview.sample.slice(0, 5);

  return (
    <fieldset className="flex flex-col gap-4">
      <legend className="mb-2 text-sm font-semibold">2. Match columns</legend>
      {preview.remembered ? (
        <Alert role="status">
          <AlertDescription>
            Using the columns you chose last time for this account.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-left text-xs">
          <caption className="sr-only">First rows of the file</caption>
          {m.hasHeader ? (
            <thead className="bg-muted/50">
              <tr>
                {preview.headers.map((h, i) => (
                  <th key={i} scope="col" className="px-2 py-1.5 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
          ) : null}
          <tbody>
            {sample.map((row, r) => (
              <tr key={r} className="border-t">
                {Array.from({ length: preview.columnCount }, (_, i) => (
                  <td key={i} className="max-w-48 truncate px-2 py-1.5">
                    {row[i] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {dataRows.toLocaleString("en-IN")} row{dataRows === 1 ? "" : "s"} to read.
      </p>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="hasHeader"
          checked={m.hasHeader}
          onChange={(e) => set("hasHeader", e.target.checked)}
          className="size-4"
        />
        The first row holds column names
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Date column"
          name="date"
          value={col(m.date)}
          onChange={(e) => set("date", Number(e.target.value))}
          error={errors?.date}
        >
          {options(false)}
        </SelectField>
        <SelectField
          label="Date format"
          name="dateFormat"
          value={m.dateFormat}
          onChange={(e) => set("dateFormat", e.target.value as DateFormat)}
          hint="Dates are never guessed: 03/04 could be March or April."
          error={errors?.dateFormat}
        >
          {DATE_FORMATS.map((f) => (
            <option key={f} value={f}>
              {DATE_FORMAT_LABELS[f]}
            </option>
          ))}
        </SelectField>

        <SelectField
          label="Amounts"
          name="amountMode"
          value={m.amountMode}
          onChange={(e) =>
            set("amountMode", e.target.value as ColumnMapping["amountMode"])
          }
        >
          <option value="signed">One amount column</option>
          <option value="split">Separate money out and money in columns</option>
        </SelectField>
        {m.amountMode === "signed" ? (
          <>
            <SelectField
              label="Amount column"
              name="amount"
              value={col(m.amount)}
              onChange={(e) => set("amount", parseCol(e.target.value))}
              error={errors?.amount}
            >
              {options(false)}
            </SelectField>
            <SelectField
              label="Money going out is shown as"
              name="outIs"
              value={m.outIs}
              onChange={(e) => set("outIs", e.target.value as ColumnMapping["outIs"])}
              hint={
                isCard
                  ? "Card statements usually show purchases as positive amounts."
                  : "Amounts ending in Dr count as money out, Cr as money in."
              }
            >
              <option value="negative">Negative (−500.00)</option>
              <option value="positive">Positive (500.00)</option>
            </SelectField>
          </>
        ) : (
          <>
            <input type="hidden" name="amount" value="" />
            <input type="hidden" name="outIs" value="negative" />
            <SelectField
              label="Money out column (debit, withdrawal)"
              name="debit"
              value={col(m.debit)}
              onChange={(e) => set("debit", parseCol(e.target.value))}
              error={errors?.debit}
            >
              {options(false)}
            </SelectField>
            <SelectField
              label="Money in column (credit, deposit)"
              name="credit"
              value={col(m.credit)}
              onChange={(e) => set("credit", parseCol(e.target.value))}
              error={errors?.credit}
            >
              {options(false)}
            </SelectField>
          </>
        )}
        {m.amountMode === "signed" ? (
          <>
            <input type="hidden" name="debit" value="" />
            <input type="hidden" name="credit" value="" />
          </>
        ) : null}

        <SelectField
          label="Description column (optional)"
          name="description"
          value={col(m.description)}
          onChange={(e) => set("description", parseCol(e.target.value))}
          error={errors?.description}
        >
          {options(true)}
        </SelectField>
        <SelectField
          label="Category column (optional)"
          name="category"
          value={col(m.category)}
          onChange={(e) => set("category", parseCol(e.target.value))}
          error={errors?.category}
          hint="Matched by name to your categories. New categories are never created."
        >
          {options(true)}
        </SelectField>
      </div>
      <Button
        type="button"
        variant="link"
        className="self-start px-0"
        onClick={() => setM(preview.mapping)}
      >
        Reset to suggested columns
      </Button>
    </fieldset>
  );
}
