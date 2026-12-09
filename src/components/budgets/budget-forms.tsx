"use client";

import { useActionState, useState } from "react";

import { useIdempotencyKey } from "@/components/accounts/use-idempotency-key";
import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { SelectField } from "@/components/forms/select-field";
import { SubmitButton } from "@/components/forms/submit-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScopeField } from "@/components/workspaces/scope-context";
import { formatPaise, parseRupees } from "@/lib/money/paise";
import { IDLE } from "@/modules/auth/form-state";
import {
  archiveBudgetAction,
  createBudgetAction,
  updateBudgetAction,
} from "@/modules/budgets/actions";

export interface CategoryOption {
  id: string;
  name: string;
  parentId: string | null;
}

export interface BudgetDefaults {
  budgetId: string;
  name: string;
  /** Rupee strings for the inputs, e.g. "5000.00". */
  overall: string;
  warnAt: string;
  limits: Record<string, string>;
}

const limitName = (id: string) => `limit_${id}`;

/** Parents first, each followed by its subcategories. */
function ordered(categories: CategoryOption[]) {
  const ids = new Set(categories.map((c) => c.id));
  const top = categories.filter((c) => !c.parentId || !ids.has(c.parentId));
  return top.flatMap((p) => [
    { ...p, child: false },
    ...categories.filter((c) => c.parentId === p.id).map((c) => ({ ...c, child: true })),
  ]);
}

/**
 * Create or edit a budget (ADR 0007 §1). Spending is never entered here; it
 * comes from the ledger. A parent category's limit includes its
 * subcategories; uncategorised spending counts towards the overall limit.
 */
export function BudgetForm({
  categories,
  thisMonth,
  today,
  existing,
}: {
  categories: CategoryOption[];
  /** "YYYY-MM" of today. */
  thisMonth: string;
  today: string;
  /** Present when editing. */
  existing?: BudgetDefaults;
}) {
  const [state, formAction, pending] = useActionState(
    existing ? updateBudgetAction : createBudgetAction,
    IDLE,
  );
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  const [period, setPeriod] = useState(values?.period ?? "monthly");
  const [overall, setOverall] = useState(values?.overall ?? existing?.overall ?? "");
  const [limits, setLimits] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const c of categories)
      out[c.id] = values?.[limitName(c.id)] ?? existing?.limits[c.id] ?? "";
    return out;
  });

  const sum = Object.values(limits).reduce((acc, v) => {
    const p = parseRupees(v);
    return v.trim() !== "" && p.ok ? acc + p.paise : acc;
  }, 0n);
  const overallPaise = parseRupees(overall);
  const exceeds = overall.trim() !== "" && overallPaise.ok && sum > overallPaise.paise;

  return (
    <form
      action={formAction}
      onSubmit={existing ? undefined : onSubmit}
      className="flex flex-col gap-5"
      noValidate
    >
      <FormMessage state={state} />
      {existing ? (
        <input type="hidden" name="budgetId" value={existing.budgetId} />
      ) : (
        <input type="hidden" name={fieldName} defaultValue="" />
      )}
      <ScopeField />

      <FormField
        label="Name"
        name="name"
        maxLength={80}
        defaultValue={values?.name ?? existing?.name}
        error={errors?.name}
        placeholder="e.g. Household"
      />

      {existing ? null : (
        <div className="grid gap-4 sm:grid-cols-3">
          <SelectField
            label="Repeats"
            name="period"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            error={errors?.period}
          >
            <option value="monthly">Every month</option>
            <option value="custom">Once, for chosen dates</option>
          </SelectField>
          {period === "monthly" ? (
            <FormField
              label="Starting month"
              name="startMonth"
              type="month"
              defaultValue={values?.startMonth ?? thisMonth}
              error={errors?.startMonth}
            />
          ) : (
            <>
              <FormField
                label="From"
                name="startsOn"
                type="date"
                defaultValue={values?.startsOn ?? today}
                error={errors?.startsOn}
              />
              <FormField
                label="To"
                name="endsOn"
                type="date"
                defaultValue={values?.endsOn}
                error={errors?.endsOn}
              />
            </>
          )}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Overall limit (₹, optional)"
          name="overall"
          inputMode="decimal"
          autoComplete="off"
          value={overall}
          onChange={(e) => setOverall(e.target.value)}
          error={errors?.overall}
          hint="All spending in the period, including uncategorised."
        />
        <FormField
          label="Warn me at (%)"
          name="warnAt"
          inputMode="numeric"
          autoComplete="off"
          defaultValue={values?.warnAt ?? existing?.warnAt ?? "80"}
          error={errors?.warnAt}
          hint="Shows “Near limit” from this share of a limit."
        />
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Category limits (optional)</legend>
        <p className="text-xs text-muted-foreground">
          Leave a category empty to skip it. A main category&apos;s limit includes its
          subcategories.
        </p>
        <ul className="flex flex-col divide-y rounded-lg border">
          {ordered(categories).map((c) => {
            const error = errors?.[limitName(c.id)];
            return (
              <li
                key={c.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
              >
                <label
                  htmlFor={`limit-${c.id}`}
                  className={`flex-1 text-sm ${c.child ? "pl-4 text-muted-foreground" : ""}`}
                >
                  {c.name}
                </label>
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-muted-foreground" aria-hidden>
                    ₹
                  </span>
                  <Input
                    id={`limit-${c.id}`}
                    name={limitName(c.id)}
                    inputMode="decimal"
                    autoComplete="off"
                    className="w-32"
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `limit-${c.id}-error` : undefined}
                    value={limits[c.id] ?? ""}
                    onChange={(e) =>
                      setLimits((prev) => ({ ...prev, [c.id]: e.target.value }))
                    }
                  />
                </div>
                {error ? (
                  <p
                    id={`limit-${c.id}-error`}
                    className="w-full text-sm text-destructive"
                  >
                    {error}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
        {errors?.limits ? (
          <p className="text-sm text-destructive">{errors.limits}</p>
        ) : null}
        <p className="text-xs text-muted-foreground" role="status">
          Category limits add up to {formatPaise(sum)}.
          {exceeds
            ? " That's more than the overall limit, which is allowed; the overall limit still applies."
            : ""}
        </p>
      </fieldset>

      <div className="sm:max-w-48">
        <SubmitButton pending={pending} pendingLabel="Saving…">
          {existing ? "Save changes" : "Create budget"}
        </SubmitButton>
      </div>
    </form>
  );
}

/** Archiving needs a second step. History and spending are unaffected. */
export function ArchiveBudgetForm({
  budgetId,
  name,
}: {
  budgetId: string;
  name: string;
}) {
  const [state, formAction, pending] = useActionState(archiveBudgetAction, IDLE);
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        Archive budget…
      </Button>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-2" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="budgetId" value={budgetId} />
      <ScopeField />
      <p className="text-sm text-muted-foreground">
        Archive “{name}”? It stops showing on your budgets and dashboard. No transactions
        change.
      </p>
      <div className="flex gap-2">
        <Button
          type="submit"
          variant="destructive"
          disabled={pending}
          aria-busy={pending}
        >
          {pending ? "Archiving…" : "Archive"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
