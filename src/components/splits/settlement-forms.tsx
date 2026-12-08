"use client";

import { useActionState, useState } from "react";

import { useIdempotencyKey } from "@/components/accounts/use-idempotency-key";
import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { SelectField } from "@/components/forms/select-field";
import { SubmitButton } from "@/components/forms/submit-button";
import { Button } from "@/components/ui/button";
import { ScopeField } from "@/components/workspaces/scope-context";
import { formatPaise } from "@/lib/money/paise";
import { IDLE } from "@/modules/auth/form-state";
import {
  linkSettlementAction,
  reverseSettlementAction,
  settlementAction,
} from "@/modules/splits/actions";

interface Option {
  id: string;
  name: string;
}

export interface OwedPair {
  debtorId: string;
  creditorId: string;
  /** Paise as a string (bigint does not cross to client components). */
  amountPaise: string;
}

/** "45000" paise → "450.00" for the amount field. */
function toRupeeInput(paise: string): string {
  const p = BigInt(paise);
  return `${p / 100n}.${(p % 100n).toString().padStart(2, "0")}`;
}

/**
 * Records money paid between two members (ADR 0006 §5). Pre-filled with the
 * full amount owed; edit it for a partial payment. Never income or expense.
 */
export function SettleUpForm({
  members,
  currentUserId,
  canRecordForOthers,
  pairs,
  personalAccounts,
  today,
}: {
  members: Option[];
  currentUserId: string;
  canRecordForOthers: boolean;
  pairs: OwedPair[];
  personalAccounts: Option[];
  today: string;
}) {
  const [state, formAction, pending] = useActionState(settlementAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;

  const mine =
    pairs.find((p) => p.debtorId === currentUserId) ??
    pairs.find((p) => p.creditorId === currentUserId) ??
    (canRecordForOthers ? pairs[0] : undefined);
  const owed = (from: string, to: string) =>
    pairs.find((p) => p.debtorId === from && p.creditorId === to)?.amountPaise ?? null;

  const [from, setFrom] = useState(values?.fromId ?? mine?.debtorId ?? "");
  const [to, setTo] = useState(values?.toId ?? mine?.creditorId ?? "");
  const [amount, setAmount] = useState(
    values?.amount ?? (mine ? toRupeeInput(mine.amountPaise) : ""),
  );
  const current = owed(from, to);
  const partOfIt = from === currentUserId || to === currentUserId;

  function choose(nextFrom: string, nextTo: string) {
    setFrom(nextFrom);
    setTo(nextTo);
    const o = owed(nextFrom, nextTo);
    setAmount(o ? toRupeeInput(o) : "");
  }

  // Members can only record settlements they are part of.
  const fromOptions = canRecordForOthers
    ? members
    : members.filter((m) => m.id === currentUserId || to === currentUserId);
  const toOptions = canRecordForOthers
    ? members
    : members.filter((m) => m.id === currentUserId || from === currentUserId);

  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex flex-col gap-4"
      noValidate
    >
      <FormMessage state={state} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <ScopeField />

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Who paid"
          name="fromId"
          value={from}
          onChange={(e) => choose(e.target.value, to)}
          error={errors?.fromId}
        >
          <option value="" disabled>
            Choose…
          </option>
          {fromOptions.map((m) => (
            <option key={m.id} value={m.id}>
              {m.id === currentUserId ? `${m.name} (you)` : m.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Paid to"
          name="toId"
          value={to}
          onChange={(e) => choose(from, e.target.value)}
          error={errors?.toId}
        >
          <option value="" disabled>
            Choose…
          </option>
          {toOptions.map((m) => (
            <option key={m.id} value={m.id}>
              {m.id === currentUserId ? `${m.name} (you)` : m.name}
            </option>
          ))}
        </SelectField>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Amount (₹)"
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          error={errors?.amount}
          hint={
            current
              ? `Owed: ${formatPaise(BigInt(current))}. Enter less for a partial payment.`
              : from && to
                ? "Nothing is owed this way round."
                : undefined
          }
        />
        <FormField
          label="Date"
          name="date"
          type="date"
          defaultValue={values?.date ?? today}
          error={errors?.date}
        />
      </div>

      {partOfIt ? (
        <SelectField
          label={
            from === currentUserId
              ? "Paid from my personal account (optional)"
              : "Received into my personal account (optional)"
          }
          name="personalAccountId"
          defaultValue={values?.personalAccountId ?? ""}
          error={errors?.personalAccountId}
          hint="Also records the money moving in your account. Not income or expense. Only you see that side."
        >
          <option value="">Don’t record a personal side</option>
          {personalAccounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </SelectField>
      ) : null}

      <FormField
        label="Note (optional)"
        name="note"
        maxLength={200}
        defaultValue={values?.note}
        error={errors?.note}
        placeholder="e.g. UPI transfer"
      />

      <div className="sm:max-w-48">
        <SubmitButton pending={pending} pendingLabel="Recording…">
          Record settlement
        </SubmitButton>
      </div>
    </form>
  );
}

/** Adds the current user's own Personal side to a settlement. */
export function LinkSettlementForm({
  settlementId,
  accounts,
  paid,
}: {
  settlementId: string;
  accounts: Option[];
  /** True when the current user paid; false when they received. */
  paid: boolean;
}) {
  const [state, formAction, pending] = useActionState(linkSettlementAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const [open, setOpen] = useState(false);
  if (state.status === "success") return <FormMessage state={state} />;
  if (!open || accounts.length === 0) {
    return accounts.length === 0 ? null : (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Record in my account…
      </Button>
    );
  }
  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex flex-col gap-2"
      noValidate
    >
      <FormMessage state={state} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <input type="hidden" name="settlementId" value={settlementId} />
      <ScopeField />
      <SelectField
        label={paid ? "Paid from" : "Received into"}
        name="accountId"
        defaultValue={accounts[0]?.id}
        error={state.status === "error" ? state.fieldErrors?.accountId : undefined}
      >
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </SelectField>
      <div className="flex gap-2">
        <SubmitButton pending={pending} pendingLabel="Saving…">
          Save
        </SubmitButton>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Reversal needs a second step and a reason. Only the recorder sees it. */
export function ReverseSettlementForm({ settlementId }: { settlementId: string }) {
  const [state, formAction, pending] = useActionState(reverseSettlementAction, IDLE);
  const [open, setOpen] = useState(false);
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  if (!open) {
    return (
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        Reverse…
      </Button>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-2" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="settlementId" value={settlementId} />
      <ScopeField />
      <p className="text-xs text-muted-foreground">
        The settlement stays in the history, marked as reversed, and the balance goes
        back. Your own personal side is reversed too.
      </p>
      <FormField
        label="Reason"
        name="reason"
        maxLength={200}
        required
        placeholder="e.g. Wrong amount"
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
