"use client";

import { useActionState, useState } from "react";

import { useIdempotencyKey } from "@/components/accounts/use-idempotency-key";
import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { SelectField } from "@/components/forms/select-field";
import { SubmitButton } from "@/components/forms/submit-button";
import { IDLE } from "@/modules/auth/form-state";
import { contributionAction } from "@/modules/transactions/actions";

import { ScopeField } from "./scope-context";

interface Option {
  id: string;
  name: string;
}

/**
 * A member's contribution into a pooled account (ADR 0005 §5). Choosing one
 * of your Personal accounts records both sides: the money leaves it and
 * arrives in the shared account. Owners and admins may also record a
 * contribution for another member, shared side only.
 */
export function ContributionForm({
  poolAccounts,
  personalAccounts,
  members,
  currentUserId,
  today,
}: {
  poolAccounts: Option[];
  personalAccounts: Option[];
  /** Other active members; empty unless the caller is an owner or admin. */
  members: Option[];
  currentUserId: string;
  today: string;
}) {
  const [state, formAction, pending] = useActionState(contributionAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  const [contributor, setContributor] = useState(values?.contributorId ?? "");
  const forOther = contributor !== "" && contributor !== currentUserId;

  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex flex-col gap-4"
      noValidate
    >
      <FormMessage state={state} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <ScopeField />

      {members.length > 0 ? (
        <SelectField
          label="Contributed by"
          name="contributorId"
          value={contributor}
          onChange={(e) => setContributor(e.target.value)}
          error={errors?.contributorId}
        >
          <option value="">Me</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </SelectField>
      ) : null}

      <SelectField
        label="Into shared account"
        name="poolAccountId"
        defaultValue={values?.poolAccountId ?? poolAccounts[0]?.id ?? ""}
        error={errors?.poolAccountId}
      >
        {poolAccounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </SelectField>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Amount (₹)"
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values?.amount}
          error={errors?.amount}
        />
        <FormField
          label="Date"
          name="date"
          type="date"
          defaultValue={values?.date ?? today}
          error={errors?.date}
        />
      </div>

      {forOther ? (
        <p className="text-sm text-muted-foreground">
          Only the shared side is recorded. Their personal accounts stay private to them.
        </p>
      ) : (
        <SelectField
          label="From my personal account (optional)"
          name="sourceAccountId"
          defaultValue={values?.sourceAccountId ?? ""}
          error={errors?.sourceAccountId}
          hint="Also records the money leaving your account. Only you see that side."
        >
          <option value="">Don’t record a personal side</option>
          {personalAccounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </SelectField>
      )}

      <FormField
        label="Note (optional)"
        name="description"
        maxLength={200}
        defaultValue={values?.description}
        error={errors?.description}
      />

      <div className="sm:max-w-48">
        <SubmitButton pending={pending} pendingLabel="Recording…">
          Record contribution
        </SubmitButton>
      </div>
    </form>
  );
}
