"use client";

import { useActionState, useId, useState } from "react";

import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { createInstrumentAction } from "@/modules/accounts/actions";
import { IDLE } from "@/modules/auth/form-state";
import { ScopeField } from "@/components/workspaces/scope-context";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30";

const TYPES = [
  { value: "upi", label: "UPI" },
  { value: "debit_card", label: "Debit card" },
  { value: "other", label: "Other payment method" },
] as const;

export function InstrumentForm({
  bankAccounts,
  defaultAccountId,
}: {
  bankAccounts: { id: string; name: string }[];
  defaultAccountId: string | null;
}) {
  const [state, formAction, pending] = useActionState(createInstrumentAction, IDLE);
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  const [type, setType] = useState(values?.type ?? "upi");
  const typeId = useId();
  const accountId = useId();
  const valuesKey = JSON.stringify(values ?? {});

  return (
    <form action={formAction} className="flex max-w-lg flex-col gap-4" noValidate>
      <ScopeField />
      <FormMessage state={state} />

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={accountId}>Bank account</Label>
        <select
          id={accountId}
          name="linkedAccountId"
          defaultValue={
            values?.linkedAccountId ?? defaultAccountId ?? bankAccounts[0]?.id
          }
          key={`acct-${valuesKey}`}
          aria-invalid={errors?.linkedAccountId ? true : undefined}
          className={SELECT_CLASS}
        >
          {bankAccounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          Payments with this method reduce this bank account. It never has its own
          balance.
        </p>
        {errors?.linkedAccountId ? (
          <p className="text-xs font-medium text-destructive">{errors.linkedAccountId}</p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={typeId}>Type</Label>
        <select
          id={typeId}
          name="type"
          value={type}
          onChange={(e) => setType(e.target.value)}
          className={SELECT_CLASS}
        >
          {TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </div>

      <FormField
        label="Label"
        name="label"
        required
        maxLength={60}
        placeholder={type === "upi" ? "e.g. GPay" : "e.g. HDFC debit card"}
        defaultValue={values?.label}
        key={`label-${valuesKey}`}
        hint="A name you recognise. Do not enter your UPI PIN or full card number."
        error={errors?.label}
      />
      {type === "debit_card" ? (
        <FormField
          label="Last 4 digits (optional)"
          name="last4"
          inputMode="numeric"
          autoComplete="off"
          maxLength={4}
          pattern="[0-9]{4}"
          defaultValue={values?.last4}
          key={`last4-${valuesKey}`}
          error={errors?.last4}
        />
      ) : (
        <input type="hidden" name="last4" value="" />
      )}
      <div>
        <Button type="submit" className="h-9" disabled={pending} aria-busy={pending}>
          {pending ? "Linking…" : "Link payment method"}
        </Button>
      </div>
    </form>
  );
}
