"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { paiseToRpc } from "@/lib/money/paise";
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

import {
  createGoalSchema,
  depositSchema,
  goalStatusSchema,
  updateGoalSchema,
  withdrawSchema,
} from "./schemas";
import { logEvent } from "@/lib/log";

/*
 * Savings goal actions (ADR 0007 §3). Owners and admins create, edit,
 * complete and archive goals; every member deposits and withdraws (Q5).
 * The database re-checks roles, accounts and amounts.
 */

const GENERIC = "Something went wrong. Please try again.";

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

function revalidateSavings(scope: WorkspaceScope, goalId?: string) {
  revalidatePath(scopePath(scope, "/savings"));
  if (goalId) revalidatePath(scopePath(scope, `/savings/${goalId}`));
  revalidatePath(scopeHome(scope));
}

/** Money moved: balances and the ledger changed too. */
function revalidateLedger(scope: WorkspaceScope, personal: boolean) {
  revalidatePath(scopePath(scope, "/accounts"));
  revalidatePath(scopePath(scope, "/transactions"));
  if (personal && scope.type !== "personal") {
    revalidatePath("/accounts");
    revalidatePath("/transactions");
    revalidatePath("/personal");
  }
}

export async function createGoalAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, ["name", "target", "targetDate", "accountId"]);
  const parsed = createGoalSchema.safeParse({
    ...values,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope)
    return formError("Only owners and admins can create goals.", undefined, values);

  const input = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_goal", {
    p_workspace_id: scope.id,
    p_name: input.name,
    p_target_paise: paiseToRpc(input.target),
    // NULL means "no target date"; the generated types omit nullability.
    p_target_date: input.targetDate as string,
    p_account_id: input.accountId,
    p_idempotency_key: input.idempotencyKey,
  });
  if (error || !data) return formError(failure(error, "create_goal"), undefined, values);

  revalidateSavings(scope);
  redirect(scopePath(scope, `/savings/${data}?created=1`));
}

export async function updateGoalAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, ["goalId", "name", "target", "targetDate"]);
  const parsed = updateGoalSchema.safeParse(values);
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope)
    return formError("Only owners and admins can change goals.", undefined, values);

  const input = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("update_goal", {
    p_workspace_id: scope.id,
    p_goal_id: input.goalId,
    p_name: input.name,
    p_target_paise: paiseToRpc(input.target),
    p_target_date: input.targetDate as string,
  });
  if (error) return formError(failure(error, "update_goal"), undefined, values);

  revalidateSavings(scope, input.goalId);
  redirect(scopePath(scope, `/savings/${input.goalId}?saved=1`));
}

export async function goalStatusAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = goalStatusSchema.safeParse({
    goalId: formData.get("goalId"),
    status: formData.get("status"),
  });
  if (!parsed.success) return formError("Please reload the page and try again.");
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return formError("Only owners and admins can change goals.");

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_goal_status", {
    p_workspace_id: scope.id,
    p_goal_id: parsed.data.goalId,
    p_status: parsed.data.status,
  });
  if (error) return formError(failure(error, "set_goal_status"));

  revalidateSavings(scope, parsed.data.goalId);
  redirect(scopePath(scope, `/savings/${parsed.data.goalId}?${parsed.data.status}=1`));
}

export async function depositAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, ["goalId", "source", "amount", "date", "note"]);
  const parsed = depositSchema.safeParse({
    ...values,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const scope = await scopeForAction(formData, "workspace.view");
  if (!scope)
    return formError("You do not have access to this space.", undefined, values);

  const input = parsed.data;
  if (input.personalAccountId && scope.type === "personal")
    return formError(undefined, { source: "Choose an account." }, values);

  const supabase = await createClient();
  const { error } = await supabase.rpc("deposit_to_goal", {
    p_workspace_id: scope.id,
    p_goal_id: input.goalId,
    p_amount_paise: paiseToRpc(input.amount),
    p_effective_date: input.date,
    p_note: input.note ?? "",
    p_idempotency_key: input.idempotencyKey,
    ...(input.fromAccountId ? { p_from_account_id: input.fromAccountId } : {}),
    ...(input.personalAccountId
      ? { p_personal_account_id: input.personalAccountId }
      : {}),
  });
  if (error) return formError(failure(error, "deposit_to_goal"), undefined, values);

  revalidateSavings(scope, input.goalId);
  revalidateLedger(scope, input.personalAccountId !== null);
  redirect(scopePath(scope, `/savings/${input.goalId}?deposited=1`));
}

export async function withdrawAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, [
    "goalId",
    "toAccountId",
    "amount",
    "date",
    "note",
  ]);
  const parsed = withdrawSchema.safeParse({
    ...values,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const scope = await scopeForAction(formData, "workspace.view");
  if (!scope)
    return formError("You do not have access to this space.", undefined, values);

  const input = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("withdraw_from_goal", {
    p_workspace_id: scope.id,
    p_goal_id: input.goalId,
    p_to_account_id: input.toAccountId,
    p_amount_paise: paiseToRpc(input.amount),
    p_effective_date: input.date,
    p_note: input.note ?? "",
    p_idempotency_key: input.idempotencyKey,
  });
  if (error) return formError(failure(error, "withdraw_from_goal"), undefined, values);

  revalidateSavings(scope, input.goalId);
  revalidateLedger(scope, false);
  redirect(scopePath(scope, `/savings/${input.goalId}?withdrawn=1`));
}
