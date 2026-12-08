"use client";

import { useActionState, useState } from "react";

import { useIdempotencyKey } from "@/components/accounts/use-idempotency-key";
import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { ScopeField } from "@/components/workspaces/scope-context";
import { IDLE } from "@/modules/auth/form-state";
import { reverseSplitExpenseAction } from "@/modules/splits/actions";
import { reverseAction, reverseContributionAction } from "@/modules/transactions/actions";

/** Reversal requires an explicit second step and a reason (high-impact action). */
export function ReverseForm({
  journalId,
  contribution = false,
  split = false,
}: {
  journalId: string;
  /** Contributions reverse through reverse_contribution (both sides at once). */
  contribution?: boolean;
  /** Split expenses reverse through reverse_split_expense (ADR 0006). */
  split?: boolean;
}) {
  const [state, formAction, pending] = useActionState(
    split
      ? reverseSplitExpenseAction
      : contribution
        ? reverseContributionAction
        : reverseAction,
    IDLE,
  );
  const { onSubmit, fieldName } = useIdempotencyKey();
  const [open, setOpen] = useState(false);
  const errors = state.status === "error" ? state.fieldErrors : undefined;

  if (state.status === "success") return <FormMessage state={state} />;

  if (!open) {
    return (
      <Button variant="destructive" onClick={() => setOpen(true)}>
        Reverse transaction…
      </Button>
    );
  }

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
      <p className="text-sm text-muted-foreground">
        This posts an equal and opposite entry. The original stays in the history, marked
        as reversed.
        {contribution || split
          ? " If it came from a personal account, that side is reversed too."
          : ""}
        {split ? " The split is cancelled, so everyone's balance goes back." : ""} This
        cannot be undone.
      </p>
      <FormField
        label="Reason"
        name="reason"
        maxLength={200}
        required
        placeholder="e.g. Entered twice"
        error={errors?.reason}
      />
      <div className="flex gap-2">
        <Button
          type="submit"
          variant="destructive"
          disabled={pending}
          aria-busy={pending}
        >
          {pending ? "Reversing…" : "Confirm reversal"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
