"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { paiseToRpc } from "@/lib/money/paise";
import { createClient } from "@/lib/supabase/server";
import { formError, type FormState } from "@/modules/auth/form-state";
import { toFieldErrors } from "@/modules/auth/schemas";
import {
  scopeForAction,
  scopePath,
  type WorkspaceScope,
} from "@/modules/workspaces/scope";

import { archiveSchema, createAccountSchema, createInstrumentSchema } from "./schemas";
import { logEvent } from "@/lib/log";

/*
 * Account server actions. The workspace comes from the optional
 * `workspaceId` form field (Personal when absent); membership and role are
 * re-checked here and again by the database functions.
 * Amounts cross to the database as integer paise only.
 */

const GENERIC = "Something went wrong. Please try again.";

function str(formData: FormData, name: string): string {
  const v = formData.get(name);
  return typeof v === "string" ? v : "";
}

function accountsPath(scope: WorkspaceScope) {
  return scopePath(scope, "/accounts");
}

export async function createAccountAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = {
    name: str(formData, "name"),
    type: str(formData, "type"),
    openingBalance: str(formData, "openingBalance"),
    openingDate: str(formData, "openingDate"),
    institutionLabel: str(formData, "institutionLabel"),
    creditLimit: str(formData, "creditLimit"),
  };
  const parsed = createAccountSchema.safeParse({
    ...values,
    idempotencyKey: str(formData, "idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);

  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return formError("You do not have permission to add accounts here.");
  const workspaceId = scope.id;

  const input = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_account", {
    p_workspace_id: workspaceId,
    p_name: input.name,
    p_type: input.type,
    p_opening_balance_paise: paiseToRpc(input.openingBalance),
    p_opening_date: input.openingDate,
    p_idempotency_key: input.idempotencyKey,
    ...(input.institutionLabel ? { p_institution_label: input.institutionLabel } : {}),
    ...(input.creditLimitPaise !== null
      ? { p_credit_limit_paise: paiseToRpc(input.creditLimitPaise) }
      : {}),
  });

  if (error) {
    if (error.code === "23505" && error.message.includes("accounts_active_name_unique")) {
      return formError(
        undefined,
        { name: "You already have an active account with this name." },
        values,
      );
    }
    logEvent("error", "create_account failed", { code: error.code });
    return formError(GENERIC, undefined, values);
  }

  revalidatePath(accountsPath(scope));
  redirect(accountsPath(scope));
}

export async function createInstrumentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = {
    type: str(formData, "type"),
    label: str(formData, "label"),
    linkedAccountId: str(formData, "linkedAccountId"),
    last4: str(formData, "last4"),
  };
  const parsed = createInstrumentSchema.safeParse(values);
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);

  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return formError("You do not have permission to add payment methods.");
  const workspaceId = scope.id;

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_payment_instrument", {
    p_workspace_id: workspaceId,
    p_type: parsed.data.type,
    p_label: parsed.data.label,
    p_linked_account_id: parsed.data.linkedAccountId,
    ...(parsed.data.last4 ? { p_last4: parsed.data.last4 } : {}),
  });

  if (error) {
    if (error.code === "22023") {
      return formError(
        undefined,
        { linkedAccountId: "Choose one of your active bank accounts." },
        values,
      );
    }
    logEvent("error", "create_payment_instrument failed", { code: error.code });
    return formError(GENERIC, undefined, values);
  }

  revalidatePath(accountsPath(scope));
  redirect(accountsPath(scope));
}

export async function archiveAccountAction(formData: FormData): Promise<void> {
  const parsed = archiveSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) return;
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return;
  const workspaceId = scope.id;

  const supabase = await createClient();
  const { error } = await supabase.rpc("archive_account", {
    p_workspace_id: workspaceId,
    p_account_id: parsed.data.id,
  });
  if (error) logEvent("error", "archive_account failed", { code: error.code });
  revalidatePath(accountsPath(scope));
}

export async function archiveInstrumentAction(formData: FormData): Promise<void> {
  const parsed = archiveSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) return;
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return;
  const workspaceId = scope.id;

  const supabase = await createClient();
  const { error } = await supabase.rpc("archive_payment_instrument", {
    p_workspace_id: workspaceId,
    p_instrument_id: parsed.data.id,
  });
  if (error) logEvent("error", "archive_payment_instrument failed", { code: error.code });
  revalidatePath(accountsPath(scope));
}
