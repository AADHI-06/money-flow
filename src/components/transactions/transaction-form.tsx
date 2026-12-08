"use client";

import { useActionState, useState } from "react";

import { useIdempotencyKey } from "@/components/accounts/use-idempotency-key";
import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { ACCOUNT_TYPE_LABELS } from "@/modules/accounts/model";
import { IDLE } from "@/modules/auth/form-state";
import { createTransactionAction } from "@/modules/transactions/actions";
import {
  ENTRY_ACCOUNTS,
  ENTRY_HELP,
  ENTRY_LABELS,
  ENTRY_TYPES,
  type EntryType,
} from "@/modules/transactions/model";

import {
  type AccountOption,
  type CategoryOption,
  type InstrumentOption,
  orderedCategoryOptions,
} from "./options";
import { ScopeField, useScope } from "@/components/workspaces/scope-context";

interface TransactionFormProps {
  accounts: AccountOption[];
  instruments: InstrumentOption[];
  categories: CategoryOption[];
  today: string;
  defaultType: EntryType;
}

export function TransactionForm({
  accounts,
  instruments,
  categories,
  today,
  defaultType,
}: TransactionFormProps) {
  const [state, formAction, pending] = useActionState(createTransactionAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const { base } = useScope();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  const [type, setType] = useState<EntryType>(
    (values?.type as EntryType | undefined) ?? defaultType,
  );
  const config = ENTRY_ACCOUNTS[type];
  const fromAccounts = accounts.filter((a) => config.from.types.includes(a.type));
  const toAccounts = config.to
    ? accounts.filter((a) => config.to!.types.includes(a.type))
    : [];
  const [fromId, setFromId] = useState<string>(
    values?.accountId ?? fromAccounts[0]?.id ?? "",
  );
  const effectiveFromId = fromAccounts.some((a) => a.id === fromId)
    ? fromId
    : (fromAccounts[0]?.id ?? "");
  const linkedInstruments = instruments.filter(
    (i) => i.linkedAccountId === effectiveFromId,
  );
  const categoryKind = type === "income" ? "income" : "expense";
  const categoryOptions = orderedCategoryOptions(categories, categoryKind);
  const showCategory = type === "expense" || type === "income";
  const valuesKey = `${type}-${JSON.stringify(values ?? {})}`;

  const missing =
    fromAccounts.length === 0 || (config.to !== undefined && toAccounts.length === 0);

  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex max-w-xl flex-col gap-5"
      noValidate
    >
      <FormMessage state={state} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <ScopeField />

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Type</legend>
        <div className="flex flex-wrap gap-2">
          {ENTRY_TYPES.map((t) => (
            <label
              key={t}
              className="cursor-pointer rounded-lg border px-3 py-1.5 text-sm has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
            >
              <input
                type="radio"
                name="type"
                value={t}
                checked={type === t}
                onChange={() => setType(t)}
                className="sr-only"
              />
              {ENTRY_LABELS[t]}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{ENTRY_HELP[type]}</p>
      </fieldset>

      {missing ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          You need{" "}
          {config.from.types
            .map((t) => ACCOUNT_TYPE_LABELS[t].toLowerCase())
            .join(" or ")}
          {config.to
            ? ` and ${config.to.types.map((t) => ACCOUNT_TYPE_LABELS[t].toLowerCase()).join(" or ")}`
            : ""}{" "}
          accounts for this.{" "}
          <a href={`${base}/accounts/new`} className="underline underline-offset-4">
            Add an account
          </a>
          .
        </p>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label={config.from.label}
              name="accountId"
              value={effectiveFromId}
              onChange={(e) => setFromId(e.target.value)}
              error={errors?.accountId}
            >
              {fromAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({ACCOUNT_TYPE_LABELS[a.type]})
                </option>
              ))}
            </SelectField>
            {config.to ? (
              <SelectField
                label={config.to.label}
                name="toAccountId"
                defaultValue={
                  values?.toAccountId ??
                  toAccounts.find((a) => a.id !== effectiveFromId)?.id
                }
                key={`to-${valuesKey}`}
                error={errors?.toAccountId}
              >
                {toAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({ACCOUNT_TYPE_LABELS[a.type]})
                  </option>
                ))}
              </SelectField>
            ) : null}
          </div>

          <AmountFields
            type={type}
            values={values}
            errors={errors}
            valuesKey={valuesKey}
          />

          {showCategory ? (
            <SelectField
              label="Category"
              name="categoryId"
              defaultValue={values?.categoryId ?? ""}
              key={`cat-${valuesKey}`}
              error={errors?.categoryId}
            >
              <option value="">Uncategorized</option>
              {categoryOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </SelectField>
          ) : null}

          {type === "expense" && linkedInstruments.length > 0 ? (
            <SelectField
              label="Paid with (optional)"
              name="instrumentId"
              defaultValue={values?.instrumentId ?? ""}
              key={`inst-${valuesKey}-${effectiveFromId}`}
              hint="Payment method only. The amount comes out of the bank account above."
              error={errors?.instrumentId}
            >
              <option value="">Not specified</option>
              {linkedInstruments.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.type === "upi"
                    ? "UPI"
                    : i.type === "debit_card"
                      ? "Debit card"
                      : "Other"}
                  : {i.label}
                  {i.last4 ? ` ••${i.last4}` : ""}
                </option>
              ))}
            </SelectField>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label="Date"
              name="date"
              type="date"
              defaultValue={values?.date ?? today}
              key={`date-${valuesKey}`}
              error={errors?.date}
            />
            <FormField
              label="Description (optional)"
              name="description"
              maxLength={200}
              defaultValue={values?.description}
              key={`desc-${valuesKey}`}
              error={errors?.description}
            />
          </div>

          <div>
            <Button type="submit" className="h-9" disabled={pending} aria-busy={pending}>
              {pending ? "Saving…" : `Save ${ENTRY_LABELS[type].toLowerCase()}`}
            </Button>
          </div>
        </>
      )}
    </form>
  );
}

function AmountFields({
  type,
  values,
  errors,
  valuesKey,
}: {
  type: EntryType;
  values?: Record<string, string>;
  errors?: Partial<Record<string, string>>;
  valuesKey: string;
}) {
  const field = (name: string, label: string, hint?: string) => (
    <FormField
      label={label}
      name={name}
      inputMode="decimal"
      autoComplete="off"
      defaultValue={values?.[name]}
      key={`${name}-${valuesKey}`}
      hint={hint}
      error={errors?.[name]}
    />
  );

  switch (type) {
    case "loan_repayment":
      return (
        <div className="grid gap-4 sm:grid-cols-3">
          {field("principal", "Principal (₹)", "Reduces the loan")}
          {field("interest", "Interest (₹)", "Counted as expense")}
          {field("fees", "Fees (₹)", "Counted as expense")}
        </div>
      );
    case "investment_purchase":
      return (
        <div className="grid gap-4 sm:grid-cols-2">
          {field("amount", "Amount invested (₹)")}
          {field("fees", "Fees (₹, optional)", "Counted as expense")}
        </div>
      );
    case "investment_sale":
      return (
        <div className="grid gap-4 sm:grid-cols-2">
          {field("proceeds", "Proceeds received (₹)")}
          {field(
            "costBasis",
            "Cost basis sold (₹)",
            "What you originally paid for what you sold",
          )}
        </div>
      );
    default:
      return field("amount", "Amount (₹)");
  }
}
