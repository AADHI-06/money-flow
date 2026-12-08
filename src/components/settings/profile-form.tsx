"use client";

import { useActionState, useId } from "react";

import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { IDLE } from "@/modules/auth/form-state";
import { updateProfileAction } from "@/modules/auth/profile-actions";

interface ProfileFormProps {
  displayName: string | null;
  timezone: string;
  timezones: string[];
}

export function ProfileForm({ displayName, timezone, timezones }: ProfileFormProps) {
  const [state, formAction, pending] = useActionState(updateProfileAction, IDLE);
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const tzId = useId();
  const tzErrorId = `${tzId}-error`;

  return (
    <form action={formAction} className="flex max-w-md flex-col gap-4" noValidate>
      <FormMessage state={state} />
      <FormField
        label="Display name"
        name="displayName"
        autoComplete="nickname"
        maxLength={80}
        defaultValue={displayName ?? ""}
        hint="Shown to members of shared workspaces you join."
        error={errors?.displayName}
      />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={tzId}>Timezone</Label>
        <select
          id={tzId}
          name="timezone"
          defaultValue={timezone}
          aria-invalid={errors?.timezone ? true : undefined}
          aria-describedby={errors?.timezone ? tzErrorId : undefined}
          className="h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30"
        >
          {timezones.map((tz) => (
            <option key={tz} value={tz}>
              {tz.replaceAll("_", " ")}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          Dates are stored in UTC and shown in this timezone.
        </p>
        {errors?.timezone ? (
          <p id={tzErrorId} className="text-xs font-medium text-destructive">
            {errors.timezone}
          </p>
        ) : null}
      </div>
      <div>
        <Button type="submit" className="h-9" disabled={pending} aria-busy={pending}>
          {pending ? "Saving…" : "Save profile"}
        </Button>
      </div>
    </form>
  );
}
