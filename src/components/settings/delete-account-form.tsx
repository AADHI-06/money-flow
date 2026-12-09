"use client";

import { useActionState, useState } from "react";

import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { deleteAccountAction } from "@/modules/account/actions";
import { IDLE } from "@/modules/auth/form-state";

/** Two steps: reveal, then type the account's email to confirm. */
export function DeleteAccountForm({ email }: { email: string }) {
  const [state, formAction, pending] = useActionState(deleteAccountAction, IDLE);
  const [open, setOpen] = useState(false);
  const errors = state.status === "error" ? state.fieldErrors : undefined;

  if (!open)
    return (
      <Button
        type="button"
        variant="destructive"
        className="self-start"
        onClick={() => setOpen(true)}
      >
        Delete my account…
      </Button>
    );

  return (
    <form action={formAction} className="flex max-w-md flex-col gap-4" noValidate>
      <FormMessage state={state} />
      <FormField
        label="Type your email to confirm"
        name="confirmEmail"
        type="email"
        autoComplete="off"
        placeholder={email}
        hint="This cannot be undone."
        error={errors?.confirmEmail}
      />
      <div className="flex gap-2">
        <Button type="submit" variant="destructive" disabled={pending}>
          {pending ? "Deleting…" : "Delete my account permanently"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => setOpen(false)}
          disabled={pending}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
