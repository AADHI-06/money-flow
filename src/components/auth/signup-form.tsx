"use client";

import { useSearchParams } from "next/navigation";
import { useActionState } from "react";

import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { SubmitButton } from "@/components/forms/submit-button";
import { signUpAction } from "@/modules/auth/actions";
import { IDLE } from "@/modules/auth/form-state";
import { PASSWORD_MIN_LENGTH } from "@/modules/auth/schemas";

export function SignupForm() {
  const [state, formAction, pending] = useActionState(signUpAction, IDLE);
  const next = useSearchParams().get("next") ?? "";

  if (state.status === "success") {
    return <FormMessage state={state} />;
  }

  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  const valuesKey = JSON.stringify(values ?? {});

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="next" value={next} />
      <FormField
        label="Display name (optional)"
        name="displayName"
        autoComplete="nickname"
        maxLength={80}
        defaultValue={values?.displayName}
        key={`name-${valuesKey}`}
        error={errors?.displayName}
      />
      <FormField
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        required
        defaultValue={values?.email}
        key={`email-${valuesKey}`}
        error={errors?.email}
      />
      <FormField
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        minLength={PASSWORD_MIN_LENGTH}
        hint={`At least ${PASSWORD_MIN_LENGTH} characters, including a letter and a number.`}
        error={errors?.password}
      />
      <SubmitButton pending={pending} pendingLabel="Creating account…">
        Create account
      </SubmitButton>
    </form>
  );
}
