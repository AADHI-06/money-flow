"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { paiseToRpc } from "@/lib/money/paise";
import { createClient } from "@/lib/supabase/server";
import { formError, type FormState, formSuccess } from "@/modules/auth/form-state";
import { toFieldErrors } from "@/modules/auth/schemas";
import { requireUser } from "@/modules/auth/session";
import { reverseSchema } from "@/modules/transactions/schemas";
import { friendlyWorkspaceError } from "@/modules/workspaces/errors";
import {
  scopeForAction,
  scopeHome,
  scopePath,
  type WorkspaceScope,
} from "@/modules/workspaces/scope";

import {
  linkSettlementSchema,
  parseParticipants,
  reverseSettlementSchema,
  settlementSchema,
  splitExpenseSchema,
  valueField,
} from "./schemas";
import { logEvent } from "@/lib/log";

/*
 * Split expense and settlement actions (ADR 0006). The workspace comes from
 * the form and membership is re-checked here; every database function checks
 * roles, membership and amounts again and computes the shares itself.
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

function revalidateSpace(scope: WorkspaceScope) {
  revalidatePath(scopePath(scope, "/transactions"));
  revalidatePath(scopePath(scope, "/balances"));
  revalidatePath(scopeHome(scope));
}

/** The Personal side moved too. */
function revalidatePersonal() {
  revalidatePath("/transactions");
  revalidatePath("/accounts");
  revalidatePath("/personal");
}

async function sharedScope(formData: FormData) {
  const scope = await scopeForAction(formData, "workspace.view");
  return scope && scope.type !== "personal" ? scope : null;
}

const SPLIT_FIELDS = [
  "amount",
  "date",
  "description",
  "categoryId",
  "payerId",
  "sourceAccountId",
  "method",
] as const;

export async function splitExpenseAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, SPLIT_FIELDS);
  // Echo the participant choices so the form keeps them after an error.
  const ticked = formData.getAll("participant").filter((v) => typeof v === "string");
  values.participants = ticked.join(",");
  for (const id of ticked)
    values[valueField(id)] = String(formData.get(valueField(id)) ?? "");

  const parsed = splitExpenseSchema.safeParse({
    ...values,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const input = parsed.data;
  if (input.sourceAccountId && input.payerId)
    return formError(
      undefined,
      { sourceAccountId: "Leave this empty when someone else paid." },
      values,
    );

  const participants = parseParticipants(formData, input.method, input.amount);
  if (!participants.ok)
    return formError(undefined, { participants: participants.error }, values);

  const scope = await sharedScope(formData);
  if (!scope)
    return formError("You do not have access to this space.", undefined, values);

  const user = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_split_expense", {
    p_workspace_id: scope.id,
    p_payer_id: input.payerId ?? user.id,
    p_amount_paise: paiseToRpc(input.amount),
    p_effective_date: input.date,
    p_description: input.description ?? "",
    // NULL means "no category"; the generated type omits nullability.
    p_category_id: input.categoryId as string,
    p_method: input.method,
    p_participants: participants.rpc,
    p_idempotency_key: input.idempotencyKey,
    ...(input.sourceAccountId ? { p_source_account_id: input.sourceAccountId } : {}),
  });
  if (error || !data) {
    const friendly = error ? friendlyWorkspaceError(error.message) : null;
    if (!friendly)
      logEvent("error", "record_split_expense failed", { code: error?.code });
    return formError(friendly ?? GENERIC, undefined, values);
  }

  revalidateSpace(scope);
  if (input.sourceAccountId) revalidatePersonal();
  redirect(scopePath(scope, `/transactions/${data}?saved=1`));
}

/** Reverses a split expense (and the payer's Personal side) and voids the split. */
export async function reverseSplitExpenseAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = { reason: String(formData.get("reason") ?? "") };
  const parsed = reverseSchema.safeParse({
    journalId: formData.get("journalId"),
    reason: values.reason,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);

  const scope = await sharedScope(formData);
  if (!scope) return formError("You do not have access to this space.");

  const supabase = await createClient();
  const { error } = await supabase.rpc("reverse_split_expense", {
    p_workspace_id: scope.id,
    p_journal_id: parsed.data.journalId,
    p_reason: parsed.data.reason,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) {
    const friendly = friendlyWorkspaceError(error.message);
    if (!friendly)
      logEvent("error", "reverse_split_expense failed", { code: error.code });
    return formError(friendly ?? GENERIC, undefined, values);
  }
  revalidateSpace(scope);
  revalidatePath(scopePath(scope, `/transactions/${parsed.data.journalId}`));
  revalidatePersonal();
  redirect(scopePath(scope, `/transactions/${parsed.data.journalId}?reversed=1`));
}

const SETTLEMENT_FIELDS = [
  "fromId",
  "toId",
  "amount",
  "date",
  "note",
  "personalAccountId",
] as const;

export async function settlementAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, SETTLEMENT_FIELDS);
  const parsed = settlementSchema.safeParse({
    ...values,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const input = parsed.data;

  const scope = await sharedScope(formData);
  if (!scope)
    return formError("You do not have access to this space.", undefined, values);

  const supabase = await createClient();
  const { error } = await supabase.rpc("record_settlement", {
    p_workspace_id: scope.id,
    p_from_id: input.fromId,
    p_to_id: input.toId,
    p_amount_paise: paiseToRpc(input.amount),
    p_effective_date: input.date,
    p_note: input.note ?? "",
    p_idempotency_key: input.idempotencyKey,
    ...(input.personalAccountId
      ? { p_personal_account_id: input.personalAccountId }
      : {}),
  });
  if (error) {
    const friendly = friendlyWorkspaceError(error.message);
    if (!friendly) logEvent("error", "record_settlement failed", { code: error.code });
    return formError(friendly ?? GENERIC, undefined, values);
  }
  revalidateSpace(scope);
  if (input.personalAccountId) revalidatePersonal();
  redirect(scopePath(scope, "/balances?settled=1"));
}

export async function linkSettlementAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, ["accountId"]);
  const parsed = linkSettlementSchema.safeParse({
    settlementId: formData.get("settlementId"),
    accountId: values.accountId,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);

  const scope = await sharedScope(formData);
  if (!scope) return formError("You do not have access to this space.");

  const supabase = await createClient();
  const { error } = await supabase.rpc("link_settlement_account", {
    p_workspace_id: scope.id,
    p_settlement_id: parsed.data.settlementId,
    p_account_id: parsed.data.accountId,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) {
    const friendly = friendlyWorkspaceError(error.message);
    if (!friendly)
      logEvent("error", "link_settlement_account failed", { code: error.code });
    return formError(friendly ?? GENERIC, undefined, values);
  }
  revalidateSpace(scope);
  revalidatePersonal();
  return formSuccess("Recorded in your personal account.");
}

export async function reverseSettlementAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = { reason: String(formData.get("reason") ?? "") };
  const parsed = reverseSettlementSchema.safeParse({
    settlementId: formData.get("settlementId"),
    reason: values.reason,
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);

  const scope = await sharedScope(formData);
  if (!scope) return formError("You do not have access to this space.");

  const supabase = await createClient();
  const { error } = await supabase.rpc("reverse_settlement", {
    p_workspace_id: scope.id,
    p_settlement_id: parsed.data.settlementId,
    p_reason: parsed.data.reason,
  });
  if (error) {
    const friendly = friendlyWorkspaceError(error.message);
    if (!friendly) logEvent("error", "reverse_settlement failed", { code: error.code });
    return formError(friendly ?? GENERIC, undefined, values);
  }
  revalidateSpace(scope);
  revalidatePersonal();
  redirect(scopePath(scope, "/balances?reversed=1"));
}
