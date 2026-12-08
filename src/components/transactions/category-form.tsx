"use client";

import { useActionState, useState } from "react";

import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/modules/auth/form-state";
import { createCategoryAction } from "@/modules/transactions/actions";

import type { CategoryOption } from "./options";
import { ScopeField } from "@/components/workspaces/scope-context";

export function CategoryForm({ parents }: { parents: CategoryOption[] }) {
  const [state, formAction, pending] = useActionState(createCategoryAction, IDLE);
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  const [kind, setKind] = useState<"income" | "expense">(
    (values?.kind as "income" | "expense" | undefined) ?? "expense",
  );
  const valuesKey = JSON.stringify(values ?? {}) + state.status;

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <ScopeField />
      <FormMessage state={state} />
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          label="Kind"
          name="kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as "income" | "expense")}
          error={errors?.kind}
        >
          <option value="expense">Expense</option>
          <option value="income">Income</option>
        </SelectField>
        <FormField
          label="Name"
          name="name"
          maxLength={60}
          defaultValue={values?.name}
          key={`name-${valuesKey}`}
          error={errors?.name}
        />
        <SelectField
          label="Inside (optional)"
          name="parentId"
          defaultValue={values?.parentId ?? ""}
          key={`parent-${valuesKey}-${kind}`}
          error={errors?.parentId}
        >
          <option value="">Top level</option>
          {parents
            .filter((p) => p.kind === kind && p.parentId === null)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </SelectField>
      </div>
      <div>
        <Button type="submit" disabled={pending} aria-busy={pending}>
          {pending ? "Adding…" : "Add category"}
        </Button>
      </div>
    </form>
  );
}
