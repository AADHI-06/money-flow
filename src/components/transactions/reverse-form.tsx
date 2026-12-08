"use client";

import { useActionState, useState } from "react";

import { useIdempotencyKey } from "@/components/accounts/use-idempotency-key";
import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/modules/auth/form-state";
import { reverseAction } from "@/modules/transactions/actions";

/** Reversal requires an explicit second step and a reason (high-impact action). */
export function ReverseForm({ journalId }: { journalId: string }) {
  const [state, formAction, pending] = useActionState(reverseAction, IDLE);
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
      <p className="text-sm text-muted-foreground">
        This posts an equal and opposite entry. The original stays in your history, marked
        as reversed. This cannot be undone.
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
