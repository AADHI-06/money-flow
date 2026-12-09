"use client";

import { useActionState, useState } from "react";

import { useIdempotencyKey } from "@/components/accounts/use-idempotency-key";
import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { SelectField } from "@/components/forms/select-field";
import { SubmitButton } from "@/components/forms/submit-button";
import { Button } from "@/components/ui/button";
import { ScopeField } from "@/components/workspaces/scope-context";
import { IDLE } from "@/modules/auth/form-state";
import {
  createGoalAction,
  depositAction,
  goalStatusAction,
  updateGoalAction,
  withdrawAction,
} from "@/modules/savings/actions";

interface Option {
  id: string;
  name: string;
}

export interface GoalDefaults {
  goalId: string;
  name: string;
  /** Rupee string, e.g. "50000.00". */
  target: string;
  targetDate: string;
}

/** Create or edit a goal. The savings account is chosen once, at creation. */
export function GoalForm({
  accounts,
  existing,
}: {
  /** Bank, cash or other asset accounts the savings can be kept in. */
  accounts: Option[];
  existing?: GoalDefaults;
}) {
  const [state, formAction, pending] = useActionState(
    existing ? updateGoalAction : createGoalAction,
    IDLE,
  );
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  const [accountId, setAccountId] = useState(values?.accountId ?? "");
  return (
    <form
      action={formAction}
      onSubmit={existing ? undefined : onSubmit}
      className="flex flex-col gap-5"
      noValidate
    >
      <FormMessage state={state} />
      {existing ? (
        <input type="hidden" name="goalId" value={existing.goalId} />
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
        placeholder="e.g. Emergency fund"
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Target (₹)"
          name="target"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values?.target ?? existing?.target}
          error={errors?.target}
        />
        <FormField
          label="Target date (optional)"
          name="targetDate"
          type="date"
          defaultValue={values?.targetDate ?? existing?.targetDate}
          error={errors?.targetDate}
          hint="Shows how much to set aside each month."
        />
      </div>
      {existing ? null : (
        <SelectField
          label="Kept in"
          name="accountId"
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
          error={errors?.accountId}
          hint="Deposits move money into this account. Several goals can share one account."
        >
          <option value="" disabled>
            Choose an account…
          </option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </SelectField>
      )}
      <div className="sm:max-w-48">
        <SubmitButton pending={pending} pendingLabel="Saving…">
          {existing ? "Save changes" : "Create goal"}
        </SubmitButton>
      </div>
    </form>
  );
}

/**
 * A deposit moves money into the goal's account: a transfer, never
 * spending. In a shared space a member may also deposit from their own
 * Personal account (a linked contribution, ADR 0007 Q4).
 */
export function DepositForm({
  goalId,
  spaceAccounts,
  personalAccounts,
  today,
}: {
  goalId: string;
  spaceAccounts: Option[];
  /** Only in shared spaces. */
  personalAccounts?: Option[];
  today: string;
}) {
  const [state, formAction, pending] = useActionState(depositAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  const shared = personalAccounts !== undefined;
  const [source, setSource] = useState(values?.source ?? "");
  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex flex-col gap-4"
      noValidate
    >
      <FormMessage state={state} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <input type="hidden" name="goalId" value={goalId} />
      <ScopeField />
      <SelectField
        label="From"
        name="source"
        value={source}
        onChange={(e) => setSource(e.target.value)}
        error={errors?.source}
        hint={
          source.startsWith("personal:")
            ? "Recorded as your contribution to this space. Only you see your personal side."
            : undefined
        }
      >
        <option value="" disabled>
          Choose an account…
        </option>
        {shared ? (
          <>
            <optgroup label="This space">
              {spaceAccounts.map((a) => (
                <option key={a.id} value={`space:${a.id}`}>
                  {a.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="My personal accounts">
              {personalAccounts.map((a) => (
                <option key={a.id} value={`personal:${a.id}`}>
                  {a.name}
                </option>
              ))}
            </optgroup>
          </>
        ) : (
          spaceAccounts.map((a) => (
            <option key={a.id} value={`space:${a.id}`}>
              {a.name}
            </option>
          ))
        )}
      </SelectField>
      <MoneyFields values={values} errors={errors} today={today} />
      <div className="sm:max-w-48">
        <SubmitButton pending={pending} pendingLabel="Saving…">
          Add to goal
        </SubmitButton>
      </div>
    </form>
  );
}

/** Takes money out of the goal into another account of the same workspace. */
export function WithdrawForm({
  goalId,
  accounts,
  today,
}: {
  goalId: string;
  accounts: Option[];
  today: string;
}) {
  const [state, formAction, pending] = useActionState(withdrawAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  // Controlled: React resets uncontrolled selects after a refused submit.
  const [to, setTo] = useState(values?.toAccountId ?? "");
  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex flex-col gap-4"
      noValidate
    >
      <FormMessage state={state} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <input type="hidden" name="goalId" value={goalId} />
      <ScopeField />
      <SelectField
        label="To"
        name="toAccountId"
        value={to}
        onChange={(e) => setTo(e.target.value)}
        error={errors?.toAccountId}
      >
        <option value="" disabled>
          Choose an account…
        </option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </SelectField>
      <MoneyFields values={values} errors={errors} today={today} />
      <div className="sm:max-w-48">
        <SubmitButton pending={pending} pendingLabel="Saving…">
          Withdraw
        </SubmitButton>
      </div>
    </form>
  );
}

function MoneyFields({
  values,
  errors,
  today,
}: {
  values?: Partial<Record<string, string>>;
  errors?: Partial<Record<string, string>>;
  today: string;
}) {
  return (
    <>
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
      <FormField
        label="Note (optional)"
        name="note"
        maxLength={200}
        defaultValue={values?.note}
        error={errors?.note}
      />
    </>
  );
}

/** Complete or archive a goal, with a second step. History is kept. */
export function GoalStatusForm({
  goalId,
  status,
  label,
  explanation,
}: {
  goalId: string;
  status: "completed" | "archived";
  label: string;
  explanation: string;
}) {
  const [state, formAction, pending] = useActionState(goalStatusAction, IDLE);
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        {label}…
      </Button>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-2" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="goalId" value={goalId} />
      <input type="hidden" name="status" value={status} />
      <ScopeField />
      <p className="text-sm text-muted-foreground">{explanation}</p>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending} aria-busy={pending}>
          {pending ? "Saving…" : `Confirm: ${label.toLowerCase()}`}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
