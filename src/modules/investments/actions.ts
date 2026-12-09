"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { MAX_AMOUNT_PAISE, paiseToRpc } from "@/lib/money/paise";
import { unitsToRpc, valueAtPrice } from "@/lib/money/units";
import { createClient } from "@/lib/supabase/server";
import { formError, type FormState } from "@/modules/auth/form-state";
import { toFieldErrors } from "@/modules/auth/schemas";
import { friendlyWorkspaceError } from "@/modules/workspaces/errors";
import {
  scopeForAction,
  scopeHome,
  scopePath,
  type WorkspaceScope,
} from "@/modules/workspaces/scope";

import { getHolding } from "./queries";
import {
  adjustSchema,
  archiveHoldingSchema,
  buySchema,
  createHoldingSchema,
  incomeSchema,
  sellSchema,
  updateHoldingSchema,
  valuationSchema,
} from "./schemas";
import { logEvent } from "@/lib/log";

/*
 * Holding actions (ADR 0009 §1). Owners and admins create, edit, archive
 * and adjust holdings; every member buys, sells, records income and adds
 * valuations. The database re-checks roles, accounts, units and amounts,
 * and works out the cost of units sold itself (average cost, Q2).
 */

const GENERIC = "Something went wrong. Please try again.";
const MANAGERS_ONLY = "Only owners and admins can do that.";
const NO_ACCESS = "You do not have access to this space.";

function readValues(formData: FormData, fields: readonly string[]) {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = formData.get(f);
    out[f] = typeof v === "string" ? v : "";
  }
  return out;
}

function failure(error: { message: string; code?: string } | null, fn: string) {
  const friendly = error ? friendlyWorkspaceError(error.message) : null;
  if (!friendly) logEvent("error", `${fn} failed`, { code: error?.code });
  return friendly ?? GENERIC;
}

function revalidateInvestments(scope: WorkspaceScope, holdingId?: string) {
  revalidatePath(scopePath(scope, "/investments"));
  if (holdingId) revalidatePath(scopePath(scope, `/investments/${holdingId}`));
  revalidatePath(scopePath(scope, "/analytics"));
  revalidatePath(scopeHome(scope));
  revalidatePath("/overview");
}

/** Money moved: balances and the ledger changed too. */
function revalidateLedger(scope: WorkspaceScope) {
  revalidatePath(scopePath(scope, "/accounts"));
  revalidatePath(scopePath(scope, "/transactions"));
}

const holdingPath = (scope: WorkspaceScope, id: string, flag: string) =>
  scopePath(scope, `/investments/${id}?${flag}=1`);

export async function createHoldingAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, ["accountId", "name", "assetClass"]);
  const parsed = createHoldingSchema.safeParse({
    ...values,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return formError(MANAGERS_ONLY, undefined, values);

  const input = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_holding", {
    p_workspace_id: scope.id,
    p_account_id: input.accountId,
    p_name: input.name,
    p_asset_class: input.assetClass,
    p_idempotency_key: input.idempotencyKey,
  });
  if (error || !data)
    return formError(failure(error, "create_holding"), undefined, values);

  revalidateInvestments(scope);
  redirect(holdingPath(scope, data, "created"));
}

export async function updateHoldingAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, ["holdingId", "name", "assetClass"]);
  const parsed = updateHoldingSchema.safeParse(values);
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return formError(MANAGERS_ONLY, undefined, values);

  const input = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("update_holding", {
    p_workspace_id: scope.id,
    p_holding_id: input.holdingId,
    p_name: input.name,
    p_asset_class: input.assetClass,
  });
  if (error) return formError(failure(error, "update_holding"), undefined, values);

  revalidateInvestments(scope, input.holdingId);
  redirect(holdingPath(scope, input.holdingId, "saved"));
}

export async function archiveHoldingAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = archiveHoldingSchema.safeParse({ holdingId: formData.get("holdingId") });
  if (!parsed.success) return formError("Please reload the page and try again.");
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return formError(MANAGERS_ONLY);

  const supabase = await createClient();
  const { error } = await supabase.rpc("archive_holding", {
    p_workspace_id: scope.id,
    p_holding_id: parsed.data.holdingId,
  });
  if (error) return formError(failure(error, "archive_holding"));

  revalidateInvestments(scope, parsed.data.holdingId);
  redirect(holdingPath(scope, parsed.data.holdingId, "archived"));
}

export async function buyHoldingAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, [
    "holdingId",
    "fromAccountId",
    "units",
    "amount",
    "fees",
    "date",
    "note",
  ]);
  const parsed = buySchema.safeParse({
    ...values,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const scope = await scopeForAction(formData, "workspace.view");
  if (!scope) return formError(NO_ACCESS, undefined, values);

  const input = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("buy_holding", {
    p_workspace_id: scope.id,
    p_holding_id: input.holdingId,
    p_from_account_id: input.fromAccountId,
    p_units_micro: unitsToRpc(input.units),
    p_amount_paise: paiseToRpc(input.amount),
    p_fees_paise: paiseToRpc(input.fees),
    p_effective_date: input.date,
    p_note: input.note ?? "",
    p_idempotency_key: input.idempotencyKey,
  });
  if (error) return formError(failure(error, "buy_holding"), undefined, values);

  revalidateInvestments(scope, input.holdingId);
  revalidateLedger(scope);
  redirect(holdingPath(scope, input.holdingId, "bought"));
}

export async function sellHoldingAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, [
    "holdingId",
    "toAccountId",
    "units",
    "proceeds",
    "date",
    "note",
  ]);
  const parsed = sellSchema.safeParse({
    ...values,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const scope = await scopeForAction(formData, "workspace.view");
  if (!scope) return formError(NO_ACCESS, undefined, values);

  const input = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("sell_holding", {
    p_workspace_id: scope.id,
    p_holding_id: input.holdingId,
    p_to_account_id: input.toAccountId,
    p_units_micro: unitsToRpc(input.units),
    p_proceeds_paise: paiseToRpc(input.proceeds),
    p_effective_date: input.date,
    p_note: input.note ?? "",
    p_idempotency_key: input.idempotencyKey,
  });
  if (error) return formError(failure(error, "sell_holding"), undefined, values);

  revalidateInvestments(scope, input.holdingId);
  revalidateLedger(scope);
  redirect(holdingPath(scope, input.holdingId, "sold"));
}

export async function holdingIncomeAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, [
    "holdingId",
    "toAccountId",
    "incomeType",
    "amount",
    "date",
    "note",
  ]);
  const parsed = incomeSchema.safeParse({
    ...values,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const scope = await scopeForAction(formData, "workspace.view");
  if (!scope) return formError(NO_ACCESS, undefined, values);

  const input = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_holding_income", {
    p_workspace_id: scope.id,
    p_holding_id: input.holdingId,
    p_to_account_id: input.toAccountId,
    p_amount_paise: paiseToRpc(input.amount),
    p_income_type: input.incomeType,
    p_effective_date: input.date,
    p_note: input.note ?? "",
    p_idempotency_key: input.idempotencyKey,
  });
  if (error) return formError(failure(error, "record_holding_income"), undefined, values);

  revalidateInvestments(scope, input.holdingId);
  revalidateLedger(scope);
  redirect(holdingPath(scope, input.holdingId, "income"));
}

export async function adjustHoldingAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, ["holdingId", "unitsChange", "date", "reason"]);
  const parsed = adjustSchema.safeParse({
    ...values,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return formError(MANAGERS_ONLY, undefined, values);

  const input = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("adjust_holding", {
    p_workspace_id: scope.id,
    p_holding_id: input.holdingId,
    p_units_change_micro: unitsToRpc(input.unitsChange),
    p_effective_date: input.date,
    p_reason: input.reason,
    p_idempotency_key: input.idempotencyKey,
  });
  if (error) return formError(failure(error, "adjust_holding"), undefined, values);

  revalidateInvestments(scope, input.holdingId);
  redirect(holdingPath(scope, input.holdingId, "adjusted"));
}

export async function valuationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, ["holdingId", "mode", "value", "date"]);
  const parsed = valuationSchema.safeParse({
    ...values,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const scope = await scopeForAction(formData, "workspace.view");
  if (!scope) return formError(NO_ACCESS, undefined, values);

  const input = parsed.data;
  let valuePaise = input.value;
  if (input.mode === "price") {
    // Units held now (RLS-limited read); the value is units × price.
    const holding = await getHolding(scope.id, input.holdingId);
    if (!holding)
      return formError("That holding isn't in this space.", undefined, values);
    if (holding.unitsMicro <= 0n)
      return formError(
        undefined,
        { value: "This holding has no units. Enter the total value instead." },
        values,
      );
    valuePaise = valueAtPrice(holding.unitsMicro, input.value);
    if (valuePaise > MAX_AMOUNT_PAISE)
      return formError(undefined, { value: "That value is too large." }, values);
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("add_valuation", {
    p_workspace_id: scope.id,
    p_holding_id: input.holdingId,
    p_valued_on: input.date,
    p_value_paise: paiseToRpc(valuePaise),
    p_idempotency_key: input.idempotencyKey,
  });
  if (error) return formError(failure(error, "add_valuation"), undefined, values);

  revalidateInvestments(scope, input.holdingId);
  redirect(holdingPath(scope, input.holdingId, "valued"));
}
