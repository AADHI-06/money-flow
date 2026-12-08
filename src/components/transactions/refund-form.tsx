"use client";

import { useActionState } from "react";

import { useIdempotencyKey } from "@/components/accounts/use-idempotency-key";
import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/modules/auth/form-state";
import { refundAction } from "@/modules/transactions/actions";
import { ScopeField } from "@/components/workspaces/scope-context";

export function RefundForm({
  journalId,
  maxLabel,
  today,
}: {
  journalId: string;
  maxLabel: string;
  today: string;
}) {
  const [state, formAction, pending] = useActionState(refundAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;

  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex flex-col gap-3"
      noValidate
    >
      <FormMessage state={state} />
      <input type="hidden" name="journalId" value={journalId} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <ScopeField />
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField
          label="Refund amount (₹)"
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          hint={`Up to ${maxLabel} can still be refunded.`}
          error={errors?.amount}
        />
        <FormField
          label="Refund date"
          name="date"
          type="date"
          defaultValue={today}
          error={errors?.date}
        />
      </div>
      <div>
        <Button type="submit" variant="outline" disabled={pending} aria-busy={pending}>
          {pending ? "Recording…" : "Record refund"}
        </Button>
      </div>
    </form>
  );
}
