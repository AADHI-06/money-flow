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
  adjustHoldingAction,
  archiveHoldingAction,
  buyHoldingAction,
  createHoldingAction,
  holdingIncomeAction,
  sellHoldingAction,
  updateHoldingAction,
  valuationAction,
} from "@/modules/investments/actions";
import { ASSET_CLASS_LABELS, ASSET_CLASSES } from "@/modules/investments/schemas";

interface Option {
  id: string;
  name: string;
}

type Values = Partial<Record<string, string>>;

function AccountSelect({
  label,
  name,
  accounts,
  values,
  errors,
  hint,
}: {
  label: string;
  name: string;
  accounts: Option[];
  values?: Values;
  errors?: Values;
  hint?: string;
}) {
  // Controlled: React resets uncontrolled selects after a refused submit.
  const [value, setValue] = useState(values?.[name] ?? "");
  return (
    <SelectField
      label={label}
      name={name}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      error={errors?.[name]}
      hint={hint}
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
  );
}

function AssetClassSelect({
  values,
  errors,
  initial,
}: {
  values?: Values;
  errors?: Values;
  initial?: string;
}) {
  const [value, setValue] = useState(values?.assetClass ?? initial ?? "");
  return (
    <SelectField
      label="Asset class"
      name="assetClass"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      error={errors?.assetClass}
    >
      <option value="" disabled>
        Choose…
      </option>
      {ASSET_CLASSES.map((c) => (
        <option key={c} value={c}>
          {ASSET_CLASS_LABELS[c]}
        </option>
      ))}
    </SelectField>
  );
}

function DateAndNote({
  values,
  errors,
  today,
}: {
  values?: Values;
  errors?: Values;
  today: string;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField
        label="Date"
        name="date"
        type="date"
        defaultValue={values?.date ?? today}
        error={errors?.date}
      />
      <FormField
        label="Note (optional)"
        name="note"
        maxLength={200}
        defaultValue={values?.note}
        error={errors?.note}
      />
    </div>
  );
}

/** Create a holding inside an investment account, or rename it. */
export function HoldingForm({
  accounts,
  existing,
}: {
  /** Investment accounts. Not used when editing. */
  accounts: Option[];
  existing?: { holdingId: string; name: string; assetClass: string };
}) {
  const [state, formAction, pending] = useActionState(
    existing ? updateHoldingAction : createHoldingAction,
    IDLE,
  );
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form
      action={formAction}
      onSubmit={existing ? undefined : onSubmit}
      className="flex flex-col gap-5"
      noValidate
    >
      <FormMessage state={state} />
      {existing ? (
        <input type="hidden" name="holdingId" value={existing.holdingId} />
      ) : (
        <input type="hidden" name={fieldName} defaultValue="" />
      )}
      <ScopeField />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Name"
          name="name"
          maxLength={80}
          defaultValue={values?.name ?? existing?.name}
          error={errors?.name}
          placeholder="e.g. Nifty 50 index fund"
        />
        <AssetClassSelect
          values={values}
          errors={errors}
          initial={existing?.assetClass}
        />
      </div>
      {existing ? null : (
        <AccountSelect
          label="Held in"
          name="accountId"
          accounts={accounts}
          values={values}
          errors={errors}
          hint="The investment account (for example a demat or fund account) it belongs to."
        />
      )}
      <div className="sm:max-w-48">
        <SubmitButton pending={pending} pendingLabel="Saving…">
          {existing ? "Save changes" : "Create holding"}
        </SubmitButton>
      </div>
    </form>
  );
}

/** Buying moves money into the investment; only fees are spending. */
export function BuyForm({
  holdingId,
  accounts,
  today,
}: {
  holdingId: string;
  accounts: Option[];
  today: string;
}) {
  const [state, formAction, pending] = useActionState(buyHoldingAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex flex-col gap-4"
      noValidate
    >
      <FormMessage state={state} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <input type="hidden" name="holdingId" value={holdingId} />
      <ScopeField />
      <AccountSelect
        label="Paid from"
        name="fromAccountId"
        accounts={accounts}
        values={values}
        errors={errors}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField
          label="Units"
          name="units"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values?.units}
          error={errors?.units}
          hint="Up to 6 decimal places."
        />
        <FormField
          label="Amount invested (₹)"
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values?.amount}
          error={errors?.amount}
          hint="Without fees."
        />
        <FormField
          label="Fees (₹, optional)"
          name="fees"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values?.fees}
          error={errors?.fees}
          hint="Counted as an expense."
        />
      </div>
      <DateAndNote values={values} errors={errors} today={today} />
      <div className="sm:max-w-48">
        <SubmitButton pending={pending} pendingLabel="Saving…">
          Record purchase
        </SubmitButton>
      </div>
    </form>
  );
}

/** The cost of the units sold is worked out at average cost by the database. */
export function SellForm({
  holdingId,
  accounts,
  today,
}: {
  holdingId: string;
  accounts: Option[];
  today: string;
}) {
  const [state, formAction, pending] = useActionState(sellHoldingAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex flex-col gap-4"
      noValidate
    >
      <FormMessage state={state} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <input type="hidden" name="holdingId" value={holdingId} />
      <ScopeField />
      <AccountSelect
        label="Paid into"
        name="toAccountId"
        accounts={accounts}
        values={values}
        errors={errors}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Units sold"
          name="units"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values?.units}
          error={errors?.units}
        />
        <FormField
          label="Amount received (₹)"
          name="proceeds"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values?.proceeds}
          error={errors?.proceeds}
          hint="After any charges."
        />
      </div>
      <DateAndNote values={values} errors={errors} today={today} />
      <div className="sm:max-w-48">
        <SubmitButton pending={pending} pendingLabel="Saving…">
          Record sale
        </SubmitButton>
      </div>
    </form>
  );
}

/** Dividends or interest paid into a bank or cash account (ADR 0009 Q5). */
export function IncomeForm({
  holdingId,
  accounts,
  today,
}: {
  holdingId: string;
  accounts: Option[];
  today: string;
}) {
  const [state, formAction, pending] = useActionState(holdingIncomeAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  const [type, setType] = useState(values?.incomeType ?? "dividend");
  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex flex-col gap-4"
      noValidate
    >
      <FormMessage state={state} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <input type="hidden" name="holdingId" value={holdingId} />
      <ScopeField />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Type"
          name="incomeType"
          value={type}
          onChange={(e) => setType(e.target.value)}
          error={errors?.incomeType}
        >
          <option value="dividend">Dividend</option>
          <option value="interest">Interest</option>
        </SelectField>
        <FormField
          label="Amount (₹)"
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values?.amount}
          error={errors?.amount}
        />
      </div>
      <AccountSelect
        label="Paid into"
        name="toAccountId"
        accounts={accounts}
        values={values}
        errors={errors}
        hint="Counted as income. If it was reinvested, record a purchase too."
      />
      <DateAndNote values={values} errors={errors} today={today} />
      <div className="sm:max-w-48">
        <SubmitButton pending={pending} pendingLabel="Saving…">
          Record income
        </SubmitButton>
      </div>
    </form>
  );
}

/** A memo market value; nothing is posted (ADR 0009 Q1). */
export function ValuationForm({
  holdingId,
  today,
  hasUnits,
}: {
  holdingId: string;
  today: string;
  hasUnits: boolean;
}) {
  const [state, formAction, pending] = useActionState(valuationAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  const [mode, setMode] = useState(values?.mode ?? (hasUnits ? "price" : "total"));
  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex flex-col gap-4"
      noValidate
    >
      <FormMessage state={state} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <input type="hidden" name="holdingId" value={holdingId} />
      <ScopeField />
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          label="Enter as"
          name="mode"
          value={mode}
          onChange={(e) => setMode(e.target.value)}
          error={errors?.mode}
        >
          {hasUnits ? <option value="price">Price per unit</option> : null}
          <option value="total">Total value</option>
        </SelectField>
        <FormField
          label={mode === "price" ? "Price per unit (₹)" : "Total value (₹)"}
          name="value"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values?.value}
          error={errors?.value}
        />
        <FormField
          label="As of"
          name="date"
          type="date"
          defaultValue={values?.date ?? today}
          error={errors?.date}
        />
      </div>
      <div className="sm:max-w-48">
        <SubmitButton pending={pending} pendingLabel="Saving…">
          Save valuation
        </SubmitButton>
      </div>
    </form>
  );
}

/** Units only: bonus issues, splits, corrections. Owners and admins. */
export function AdjustForm({ holdingId, today }: { holdingId: string; today: string }) {
  const [state, formAction, pending] = useActionState(adjustHoldingAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex flex-col gap-4"
      noValidate
    >
      <FormMessage state={state} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <input type="hidden" name="holdingId" value={holdingId} />
      <ScopeField />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Change in units"
          name="unitsChange"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values?.unitsChange}
          error={errors?.unitsChange}
          hint="Use a minus sign to remove units, e.g. -2."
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
        label="Reason"
        name="reason"
        maxLength={200}
        defaultValue={values?.reason}
        error={errors?.reason}
        placeholder="e.g. 1:1 bonus issue"
      />
      <div className="sm:max-w-48">
        <SubmitButton pending={pending} pendingLabel="Saving…">
          Adjust units
        </SubmitButton>
      </div>
    </form>
  );
}

/** Archive an empty holding, with a second step. History is kept. */
export function ArchiveHoldingForm({ holdingId }: { holdingId: string }) {
  const [state, formAction, pending] = useActionState(archiveHoldingAction, IDLE);
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        Archive holding…
      </Button>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-2" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="holdingId" value={holdingId} />
      <ScopeField />
      <p className="text-sm text-muted-foreground">
        It&apos;s hidden from your investments. Its history, gains and income are kept.
      </p>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending} aria-busy={pending}>
          {pending ? "Saving…" : "Confirm: archive holding"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
