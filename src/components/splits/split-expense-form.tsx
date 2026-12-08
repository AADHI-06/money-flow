"use client";

import { useActionState, useMemo, useState } from "react";

import { useIdempotencyKey } from "@/components/accounts/use-idempotency-key";
import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { SelectField } from "@/components/forms/select-field";
import { SubmitButton } from "@/components/forms/submit-button";
import { Input } from "@/components/ui/input";
import { ScopeField } from "@/components/workspaces/scope-context";
import { formatPaise, parseRupees } from "@/lib/money/paise";
import {
  allocateSplit,
  BASIS_POINTS_TOTAL,
  formatPercent,
  parsePercent,
  SPLIT_METHOD_LABELS,
  SPLIT_METHODS,
  type SplitInput,
  type SplitMethod,
} from "@/lib/money/splits";
import { IDLE } from "@/modules/auth/form-state";
import { splitExpenseAction } from "@/modules/splits/actions";

interface Option {
  id: string;
  name: string;
}

const METHOD_HELP: Record<SplitMethod, string> = {
  equal: "Everyone ticked pays the same. Any leftover paise are shown below.",
  exact: "Enter each person's amount. They must add up to the total.",
  percentage: "Enter each person's percentage. They must add up to 100%.",
  weights: "Enter shares like 1, 2 or 3. Someone with 2 pays twice as much as 1.",
};

/**
 * A shared expense one member paid personally, split among members
 * (ADR 0006). The preview uses the same rules as the database, which
 * computes the shares again when you save.
 */
export function SplitExpenseForm({
  members,
  currentUserId,
  canRecordForOthers,
  personalAccounts,
  categories,
  today,
}: {
  /** Active members, including the current user. */
  members: Option[];
  currentUserId: string;
  canRecordForOthers: boolean;
  personalAccounts: Option[];
  categories: Option[];
  today: string;
}) {
  const [state, formAction, pending] = useActionState(splitExpenseAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;

  const [payer, setPayer] = useState(values?.payerId ?? "");
  const [amount, setAmount] = useState(values?.amount ?? "");
  const [method, setMethod] = useState<SplitMethod>(
    (SPLIT_METHODS as readonly string[]).includes(values?.method ?? "")
      ? (values!.method as SplitMethod)
      : "equal",
  );
  const [ticked, setTicked] = useState<Set<string>>(
    () =>
      new Set(
        values?.participants ? values.participants.split(",") : members.map((m) => m.id),
      ),
  );
  const [inputs, setInputs] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const m of members) out[m.id] = values?.[`value_${m.id}`] ?? "";
    return out;
  });

  const names = new Map(members.map((m) => [m.id, m.name]));
  const forOther = payer !== "" && payer !== currentUserId;
  const chosen = members.filter((m) => ticked.has(m.id));

  const preview = useMemo(() => {
    const total = parseRupees(amount);
    if (!total.ok || chosen.length === 0) return null;
    const parts: SplitInput[] = [];
    for (const m of chosen) {
      if (method === "equal") {
        parts.push({ memberId: m.id });
        continue;
      }
      const raw = inputs[m.id] ?? "";
      const value =
        method === "exact"
          ? (() => {
              const p = parseRupees(raw);
              return p.ok ? p.paise : null;
            })()
          : method === "percentage"
            ? parsePercent(raw)
            : /^\d{1,4}$/.test(raw.trim())
              ? BigInt(raw.trim())
              : null;
      if (value === null) return { pending: true as const, total: total.paise };
      parts.push({ memberId: m.id, value });
    }
    return {
      pending: false as const,
      total: total.paise,
      result: allocateSplit(total.paise, method, parts),
    };
  }, [amount, chosen, inputs, method]);

  const entered = useMemo(() => {
    if (method === "exact")
      return chosen.reduce((sum, m) => {
        const p = parseRupees(inputs[m.id] ?? "");
        return p.ok ? sum + p.paise : sum;
      }, 0n);
    if (method === "percentage")
      return chosen.reduce(
        (sum, m) => sum + (parsePercent(inputs[m.id] ?? "") ?? 0n),
        0n,
      );
    return null;
  }, [chosen, inputs, method]);

  function toggle(id: string, on: boolean) {
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex flex-col gap-5"
      noValidate
    >
      <FormMessage state={state} />
      <input type="hidden" name={fieldName} defaultValue="" />
      <ScopeField />

      {canRecordForOthers ? (
        <SelectField
          label="Paid by"
          name="payerId"
          value={payer}
          onChange={(e) => setPayer(e.target.value)}
          error={errors?.payerId}
        >
          <option value="">Me</option>
          {members
            .filter((m) => m.id !== currentUserId)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
        </SelectField>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Amount (₹)"
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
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
        label="Description (optional)"
        name="description"
        maxLength={200}
        defaultValue={values?.description}
        error={errors?.description}
        placeholder="e.g. Dinner at the beach"
      />

      {categories.length > 0 ? (
        <SelectField
          label="Category (optional)"
          name="categoryId"
          defaultValue={values?.categoryId ?? ""}
          error={errors?.categoryId}
        >
          <option value="">No category</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectField>
      ) : null}

      {forOther ? (
        <p className="text-sm text-muted-foreground">
          Only the shared side is recorded. Their personal accounts stay private to them.
        </p>
      ) : (
        <SelectField
          label="Paid from my personal account (optional)"
          name="sourceAccountId"
          defaultValue={values?.sourceAccountId ?? ""}
          error={errors?.sourceAccountId}
          hint="Also records the money leaving your account. It isn't counted as your personal spending; your share shows in this space. Only you see that side."
        >
          <option value="">Don’t record a personal side</option>
          {personalAccounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </SelectField>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Split</legend>
        <div className="flex flex-wrap gap-2">
          {SPLIT_METHODS.map((m) => (
            <label
              key={m}
              className="cursor-pointer rounded-lg border px-3 py-1.5 text-sm has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
            >
              <input
                type="radio"
                name="method"
                value={m}
                checked={method === m}
                onChange={() => setMethod(m)}
                className="sr-only"
              />
              {SPLIT_METHOD_LABELS[m]}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{METHOD_HELP[method]}</p>
      </fieldset>

      <fieldset
        className="flex flex-col gap-2"
        aria-describedby={errors?.participants ? "participants-error" : undefined}
      >
        <legend className="mb-2 text-sm font-medium">Who shares it</legend>
        <ul className="flex flex-col divide-y rounded-lg border">
          {members.map((m) => {
            const on = ticked.has(m.id);
            const share =
              preview && !preview.pending && preview.result.ok
                ? preview.result.shares.find((s) => s.memberId === m.id.toLowerCase())
                : undefined;
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                <label className="flex min-w-40 flex-1 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="participant"
                    value={m.id}
                    checked={on}
                    onChange={(e) => toggle(m.id, e.target.checked)}
                    className="size-4 accent-primary"
                  />
                  {m.name}
                  {m.id === currentUserId ? (
                    <span className="text-muted-foreground">(you)</span>
                  ) : null}
                </label>
                {on && method !== "equal" ? (
                  <div className="flex items-center gap-1.5">
                    <Input
                      name={`value_${m.id}`}
                      aria-label={`${SPLIT_METHOD_LABELS[method]} for ${m.name}`}
                      inputMode={method === "weights" ? "numeric" : "decimal"}
                      autoComplete="off"
                      className="w-28"
                      value={inputs[m.id] ?? ""}
                      onChange={(e) =>
                        setInputs((prev) => ({ ...prev, [m.id]: e.target.value }))
                      }
                    />
                    <span className="text-xs text-muted-foreground">
                      {method === "exact"
                        ? "₹"
                        : method === "percentage"
                          ? "%"
                          : "shares"}
                    </span>
                  </div>
                ) : null}
                <span
                  className="ml-auto font-mono text-sm tabular-nums"
                  aria-live="polite"
                >
                  {on ? (share ? formatPaise(share.sharePaise) : "—") : "Not included"}
                </span>
              </li>
            );
          })}
        </ul>
        {errors?.participants ? (
          <p id="participants-error" className="text-sm text-destructive">
            {errors.participants}
          </p>
        ) : null}
        <SplitSummary method={method} preview={preview} entered={entered} names={names} />
      </fieldset>

      <div className="sm:max-w-48">
        <SubmitButton pending={pending} pendingLabel="Saving…">
          Save split expense
        </SubmitButton>
      </div>
    </form>
  );
}

function SplitSummary({
  method,
  preview,
  entered,
  names,
}: {
  method: SplitMethod;
  preview:
    | null
    | { pending: true; total: bigint }
    | { pending: false; total: bigint; result: ReturnType<typeof allocateSplit> };
  entered: bigint | null;
  names: Map<string, string>;
}) {
  if (!preview) {
    return (
      <p className="text-xs text-muted-foreground">
        Enter the amount and tick who shares it to see each share.
      </p>
    );
  }
  const progress =
    method === "exact" && entered !== null
      ? `Entered ${formatPaise(entered)} of ${formatPaise(preview.total)}.`
      : method === "percentage" && entered !== null
        ? `Entered ${formatPercent(entered)} of ${formatPercent(BASIS_POINTS_TOTAL)}.`
        : null;
  if (preview.pending) {
    return (
      <p className="text-xs text-muted-foreground">
        {progress ?? "Enter a value for everyone ticked."}
      </p>
    );
  }
  if (!preview.result.ok) {
    return (
      <p className="text-sm text-destructive" role="status">
        {progress ? `${progress} ` : ""}
        {preview.result.error}
      </p>
    );
  }
  const extra = preview.result.shares.filter((s) => s.gotRemainder);
  const byId = new Map([...names].map(([id, name]) => [id.toLowerCase(), name]));
  return (
    <p className="text-xs text-muted-foreground" role="status">
      Shares add up to {formatPaise(preview.total)}.
      {extra.length > 0
        ? ` ${formatPaise(BigInt(extra.length))} didn't divide evenly, so ${extra
            .map((s) => byId.get(s.memberId) ?? "a member")
            .join(
              ", ",
            )} ${extra.length === 1 ? "pays" : "each pay"} ₹0.01 more. The order is fixed, not by name.`
        : ""}
    </p>
  );
}
