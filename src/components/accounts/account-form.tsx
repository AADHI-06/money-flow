"use client";

import { useActionState, useId, useState } from "react";

import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { createAccountAction } from "@/modules/accounts/actions";
import {
  ACCOUNT_TYPE_DESCRIPTIONS,
  ACCOUNT_TYPE_LABELS,
  ACCOUNT_TYPES,
  type AccountType,
  isLiability,
} from "@/modules/accounts/model";
import { IDLE } from "@/modules/auth/form-state";

import { useIdempotencyKey } from "./use-idempotency-key";
import { ScopeField } from "@/components/workspaces/scope-context";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30";

export function AccountForm({ today }: { today: string }) {
  const [state, formAction, pending] = useActionState(createAccountAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  const [type, setType] = useState<AccountType>(
    (values?.type as AccountType | undefined) ?? "bank",
  );
  const typeId = useId();
  const owed = isLiability(type);
  const valuesKey = JSON.stringify(values ?? {});

  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex max-w-lg flex-col gap-4"
      noValidate
    >
      <FormMessage state={state} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <ScopeField />

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={typeId}>Account type</Label>
        <select
          id={typeId}
          name="type"
          value={type}
          onChange={(e) => setType(e.target.value as AccountType)}
          aria-describedby={`${typeId}-hint`}
          aria-invalid={errors?.type ? true : undefined}
          className={SELECT_CLASS}
        >
          {ACCOUNT_TYPES.map((t) => (
            <option key={t} value={t}>
              {ACCOUNT_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        <p id={`${typeId}-hint`} className="text-xs text-muted-foreground">
          {ACCOUNT_TYPE_DESCRIPTIONS[type]} UPI IDs and debit cards are not accounts: link
          them to a bank account instead.
        </p>
      </div>

      <FormField
        label="Name"
        name="name"
        required
        maxLength={80}
        placeholder={type === "bank" ? "e.g. HDFC Savings" : undefined}
        defaultValue={values?.name}
        key={`name-${valuesKey}`}
        error={errors?.name}
      />
      <FormField
        label="Institution (optional)"
        name="institutionLabel"
        maxLength={80}
        defaultValue={values?.institutionLabel}
        key={`inst-${valuesKey}`}
        hint="Display only. Never enter online banking credentials."
        error={errors?.institutionLabel}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label={owed ? "Amount owed today (₹)" : "Opening balance (₹)"}
          name="openingBalance"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values?.openingBalance ?? "0"}
          key={`open-${valuesKey}`}
          hint={owed ? "Outstanding amount you owe." : "Amount held on the opening date."}
          error={errors?.openingBalance}
        />
        <FormField
          label="As of"
          name="openingDate"
          type="date"
          defaultValue={values?.openingDate ?? today}
          key={`date-${valuesKey}`}
          error={errors?.openingDate}
        />
      </div>
      {type === "credit_card" ? (
        <FormField
          label="Credit limit (₹, optional)"
          name="creditLimit"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values?.creditLimit}
          key={`limit-${valuesKey}`}
          hint="Shown for reference. Available credit is never counted as money."
          error={errors?.creditLimit}
        />
      ) : (
        <input type="hidden" name="creditLimit" value="" />
      )}

      <p className="text-xs text-muted-foreground">
        The opening balance is recorded as an auditable opening entry. To correct it
        later, reconcile the account instead of editing it.
      </p>
      <div>
        <Button type="submit" className="h-9" disabled={pending} aria-busy={pending}>
          {pending ? "Adding…" : "Add account"}
        </Button>
      </div>
    </form>
  );
}
