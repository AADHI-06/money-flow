"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { paiseToRpc } from "@/lib/money/paise";
import { createClient } from "@/lib/supabase/server";
import { formError, type FormState } from "@/modules/auth/form-state";
import { toFieldErrors } from "@/modules/auth/schemas";
import { listCategories } from "@/modules/transactions/queries";
import { friendlyWorkspaceError } from "@/modules/workspaces/errors";
import {
  scopeForAction,
  scopeHome,
  scopePath,
  type WorkspaceScope,
} from "@/modules/workspaces/scope";

import { getBudget } from "./queries";
import {
  archiveBudgetSchema,
  createBudgetSchema,
  limitField,
  parseLimits,
  updateBudgetSchema,
} from "./schemas";
import { logEvent } from "@/lib/log";

/*
 * Budget actions (ADR 0007 §1). Owners and admins manage budgets (Q5); the
 * Personal owner is its owner. The workspace comes from the form and the
 * role is re-checked here and again in the database functions.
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

function revalidateBudgets(scope: WorkspaceScope) {
  revalidatePath(scopePath(scope, "/budgets"));
  revalidatePath(scopeHome(scope));
}

/** Expense categories a limit may name: active ones, plus any already on the budget. */
async function allowedCategories(workspaceId: string, keep: readonly string[] = []) {
  const categories = await listCategories(workspaceId);
  return categories
    .filter((c) => c.kind === "expense" && (c.status === "active" || keep.includes(c.id)))
    .map((c) => c.id);
}

function limitsToRpc(limits: { categoryId: string; limitPaise: bigint }[]) {
  return limits.map((l) => ({
    category_id: l.categoryId,
    limit_paise: l.limitPaise.toString(),
  }));
}

function echoLimits(
  formData: FormData,
  ids: readonly string[],
  values: Record<string, string>,
) {
  for (const id of ids)
    values[limitField(id)] = String(formData.get(limitField(id)) ?? "");
}

function failure(error: { message: string; code?: string } | null, fn: string) {
  const friendly = error ? friendlyWorkspaceError(error.message) : null;
  if (!friendly) logEvent("error", `${fn} failed`, { code: error?.code });
  return friendly ?? GENERIC;
}

const CREATE_FIELDS = [
  "name",
  "period",
  "startMonth",
  "startsOn",
  "endsOn",
  "overall",
  "warnAt",
] as const;

export async function createBudgetAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, CREATE_FIELDS);
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope)
    return formError("Only owners and admins can manage budgets.", undefined, values);
  const allowed = await allowedCategories(scope.id);
  echoLimits(formData, allowed, values);

  const parsed = createBudgetSchema.safeParse({
    ...values,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  const limits = parseLimits(formData, allowed);
  if (!parsed.success || !limits.ok)
    return formError(
      undefined,
      {
        ...(parsed.success ? {} : toFieldErrors(parsed.error)),
        ...(limits.ok ? {} : limits.errors),
      },
      values,
    );
  const input = parsed.data;
  if (input.overall === null && limits.limits.length === 0)
    return formError(
      undefined,
      { overall: "Set an overall limit, a category limit, or both." },
      values,
    );

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_budget", {
    p_workspace_id: scope.id,
    p_name: input.name,
    p_period: input.period,
    p_starts_on: input.startsOn,
    // NULL means "none"; the generated types omit nullability.
    p_ends_on: input.endsOn as string,
    p_overall_limit_paise: (input.overall === null
      ? null
      : paiseToRpc(input.overall)) as number,
    p_warn_at_percent: input.warnAt,
    p_categories: limitsToRpc(limits.limits),
    p_idempotency_key: input.idempotencyKey,
  });
  if (error) return formError(failure(error, "create_budget"), undefined, values);

  revalidateBudgets(scope);
  redirect(scopePath(scope, "/budgets?created=1"));
}

export async function updateBudgetAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData, ["budgetId", "name", "overall", "warnAt"]);
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope)
    return formError("Only owners and admins can manage budgets.", undefined, values);
  const budget = await getBudget(scope.id, values.budgetId ?? "");
  if (!budget || budget.status !== "active")
    return formError("This budget can no longer be changed.", undefined, values);
  const allowed = await allowedCategories(
    scope.id,
    budget.limits.map((l) => l.categoryId),
  );
  echoLimits(formData, allowed, values);

  const parsed = updateBudgetSchema.safeParse(values);
  const limits = parseLimits(formData, allowed);
  if (!parsed.success || !limits.ok)
    return formError(
      undefined,
      {
        ...(parsed.success ? {} : toFieldErrors(parsed.error)),
        ...(limits.ok ? {} : limits.errors),
      },
      values,
    );
  const input = parsed.data;
  if (input.overall === null && limits.limits.length === 0)
    return formError(
      undefined,
      { overall: "Set an overall limit, a category limit, or both." },
      values,
    );

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_budget", {
    p_workspace_id: scope.id,
    p_budget_id: input.budgetId,
    p_name: input.name,
    p_overall_limit_paise: (input.overall === null
      ? null
      : paiseToRpc(input.overall)) as number,
    p_warn_at_percent: input.warnAt,
    p_categories: limitsToRpc(limits.limits),
  });
  if (error) return formError(failure(error, "update_budget"), undefined, values);

  revalidateBudgets(scope);
  redirect(scopePath(scope, "/budgets?saved=1"));
}

export async function archiveBudgetAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = archiveBudgetSchema.safeParse({ budgetId: formData.get("budgetId") });
  if (!parsed.success) return formError("Please reload the page and try again.");
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return formError("Only owners and admins can manage budgets.");

  const supabase = await createClient();
  const { error } = await supabase.rpc("archive_budget", {
    p_workspace_id: scope.id,
    p_budget_id: parsed.data.budgetId,
  });
  if (error) return formError(failure(error, "archive_budget"));

  revalidateBudgets(scope);
  redirect(scopePath(scope, "/budgets?archived=1"));
}
