"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { paiseToRpc } from "@/lib/money/paise";
import { createClient } from "@/lib/supabase/server";
import { formError, type FormState, formSuccess } from "@/modules/auth/form-state";
import { toFieldErrors } from "@/modules/auth/schemas";
import { checkWorkspaceMembership } from "@/modules/workspaces/authorization";
import { getPersonalWorkspace } from "@/modules/workspaces/queries";

import {
  categorySchema,
  refundSchema,
  reverseSchema,
  type TransactionEntry,
  transactionEntrySchema,
} from "./schemas";

/*
 * Transaction server actions. The workspace is resolved on the server and
 * membership/role checked here; each database function re-checks role,
 * account types and amounts. Money crosses as integer paise only.
 */

const GENERIC = "Something went wrong. Please try again.";

const FIELDS = [
  "type",
  "accountId",
  "toAccountId",
  "amount",
  "principal",
  "interest",
  "fees",
  "proceeds",
  "costBasis",
  "categoryId",
  "instrumentId",
  "date",
  "description",
] as const;

function readValues(formData: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of FIELDS) {
    const v = formData.get(f);
    out[f] = typeof v === "string" ? v : "";
  }
  return out;
}

async function personalWorkspaceFor(
  capability: "workspace.view" | "workspace.update_settings",
): Promise<string | null> {
  const personal = await getPersonalWorkspace();
  const check = await checkWorkspaceMembership(personal.id, capability);
  return check.ok ? check.membership.workspaceId : null;
}

type RpcCall = { fn: string; args: Record<string, unknown> };

function toRpc(ws: string, e: TransactionEntry): RpcCall {
  const base = {
    p_workspace_id: ws,
    p_effective_date: e.date,
    p_description: e.description ?? "",
    p_idempotency_key: e.idempotencyKey,
  };
  switch (e.type) {
    case "expense":
      return {
        fn: "record_expense",
        args: {
          ...base,
          p_funding_account_id: e.accountId,
          p_amount_paise: paiseToRpc(e.amount),
          ...(e.categoryId ? { p_category_id: e.categoryId } : {}),
          ...(e.instrumentId ? { p_payment_instrument_id: e.instrumentId } : {}),
        },
      };
    case "income":
      return {
        fn: "record_income",
        args: {
          ...base,
          p_account_id: e.accountId,
          p_amount_paise: paiseToRpc(e.amount),
          ...(e.categoryId ? { p_category_id: e.categoryId } : {}),
        },
      };
    case "transfer":
      return {
        fn: "record_transfer",
        args: {
          ...base,
          p_from_account_id: e.accountId,
          p_to_account_id: e.toAccountId,
          p_amount_paise: paiseToRpc(e.amount),
        },
      };
    case "card_payment":
      return {
        fn: "pay_credit_card",
        args: {
          ...base,
          p_from_account_id: e.accountId,
          p_card_account_id: e.toAccountId,
          p_amount_paise: paiseToRpc(e.amount),
        },
      };
    case "loan_disbursement":
      return {
        fn: "record_loan_disbursement",
        args: {
          ...base,
          p_loan_account_id: e.accountId,
          p_to_account_id: e.toAccountId,
          p_amount_paise: paiseToRpc(e.amount),
        },
      };
    case "loan_repayment":
      return {
        fn: "record_loan_repayment",
        args: {
          ...base,
          p_from_account_id: e.accountId,
          p_loan_account_id: e.toAccountId,
          p_principal_paise: paiseToRpc(e.principal),
          p_interest_paise: paiseToRpc(e.interest),
          p_fees_paise: paiseToRpc(e.fees),
        },
      };
    case "investment_purchase":
      return {
        fn: "record_investment_purchase",
        args: {
          ...base,
          p_from_account_id: e.accountId,
          p_investment_account_id: e.toAccountId,
          p_amount_paise: paiseToRpc(e.amount),
          p_fees_paise: paiseToRpc(e.fees),
        },
      };
    case "investment_sale":
      return {
        fn: "record_investment_sale",
        args: {
          ...base,
          p_investment_account_id: e.accountId,
          p_to_account_id: e.toAccountId,
          p_proceeds_paise: paiseToRpc(e.proceeds),
          p_cost_basis_paise: paiseToRpc(e.costBasis),
        },
      };
  }
}

/** Maps safe, user-actionable database messages; everything else is generic. */
function friendlyDbError(message: string): string | null {
  const known: [RegExp, string][] = [
    [
      /exceeds the outstanding loan balance/,
      "Principal is more than the loan's outstanding balance.",
    ],
    [
      /exceeds the investment account balance/,
      "Cost basis is more than the investment holds.",
    ],
    [
      /linked to the funding bank account/,
      "That payment method isn't linked to this account.",
    ],
    [/account is archived/, "One of the accounts is archived."],
    [
      /must be one of/,
      "One of the chosen accounts can't be used for this kind of entry.",
    ],
    [/category is archived/, "That category is archived."],
    [/must match the line/, "Choose a category of the right kind."],
    [/too far in the future/, "The date is too far in the future."],
    [
      /exceeds the amount still refundable/,
      "That's more than the amount still refundable.",
    ],
    [/reverse the refunds/, "Reverse this transaction's refunds first."],
    [/already reversed/, "This transaction has already been reversed."],
    [/only reverse journals they posted/, "You can only reverse entries you recorded."],
  ];
  return known.find(([re]) => re.test(message))?.[1] ?? null;
}

export async function createTransactionAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readValues(formData);
  const parsed = transactionEntrySchema.safeParse({
    ...values,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);

  const ws = await personalWorkspaceFor("workspace.view");
  if (!ws)
    return formError("You do not have access to this workspace.", undefined, values);

  const { fn, args } = toRpc(ws, parsed.data);
  const supabase = await createClient();
  // The typed client cannot narrow a dynamic function name; args are built per
  // function above and validated again by the database.
  const { data, error } = await (
    supabase.rpc as unknown as (
      f: string,
      a: Record<string, unknown>,
    ) => Promise<{
      data: string | null;
      error: { code?: string; message: string } | null;
    }>
  )(fn, args);

  if (error || !data) {
    const friendly = error ? friendlyDbError(error.message) : null;
    if (!friendly) console.error(`${fn} failed`, error?.code);
    return formError(friendly ?? GENERIC, undefined, values);
  }

  revalidatePath("/transactions");
  revalidatePath("/accounts");
  revalidatePath("/personal");
  redirect(`/transactions/${data}?saved=1`);
}

export async function refundAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = {
    amount: String(formData.get("amount") ?? ""),
    date: String(formData.get("date") ?? ""),
  };
  const parsed = refundSchema.safeParse({
    journalId: formData.get("journalId"),
    amount: values.amount,
    date: values.date,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);

  const ws = await personalWorkspaceFor("workspace.view");
  if (!ws) return formError("You do not have access to this workspace.");

  const supabase = await createClient();
  const { error } = await supabase.rpc("record_refund", {
    p_workspace_id: ws,
    p_original_journal_id: parsed.data.journalId,
    p_amount_paise: paiseToRpc(parsed.data.amount),
    p_effective_date: parsed.data.date,
    p_description: "",
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) {
    const friendly = friendlyDbError(error.message);
    if (!friendly) console.error("record_refund failed", error.code);
    return formError(friendly ?? GENERIC, undefined, values);
  }
  revalidatePath(`/transactions/${parsed.data.journalId}`);
  revalidatePath("/transactions");
  revalidatePath("/accounts");
  revalidatePath("/personal");
  // Redirect so the page (not the possibly-unmounted form) confirms success.
  redirect(`/transactions/${parsed.data.journalId}?refunded=1`);
}

export async function reverseAction(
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

  const ws = await personalWorkspaceFor("workspace.view");
  if (!ws) return formError("You do not have access to this workspace.");

  const supabase = await createClient();
  const { error } = await supabase.rpc("reverse_journal", {
    p_workspace_id: ws,
    p_journal_id: parsed.data.journalId,
    p_reason: parsed.data.reason,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) {
    const friendly = friendlyDbError(error.message);
    if (!friendly) console.error("reverse_journal failed", error.code);
    return formError(friendly ?? GENERIC, undefined, values);
  }
  revalidatePath(`/transactions/${parsed.data.journalId}`);
  revalidatePath("/transactions");
  revalidatePath("/accounts");
  revalidatePath("/personal");
  // The reverse form disappears once the entry is reversed, so confirm on the page.
  redirect(`/transactions/${parsed.data.journalId}?reversed=1`);
}

export async function createCategoryAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = {
    name: String(formData.get("name") ?? ""),
    kind: String(formData.get("kind") ?? ""),
    parentId: String(formData.get("parentId") ?? ""),
  };
  const parsed = categorySchema.safeParse(values);
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);

  const ws = await personalWorkspaceFor("workspace.update_settings");
  if (!ws) return formError("You do not have permission to manage categories.");

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_category", {
    p_workspace_id: ws,
    p_name: parsed.data.name,
    p_kind: parsed.data.kind,
    ...(parsed.data.parentId ? { p_parent_id: parsed.data.parentId } : {}),
  });
  if (error) {
    if (error.code === "23505") {
      return formError(
        undefined,
        { name: "A category with this name already exists." },
        values,
      );
    }
    if (error.code === "23514") {
      return formError(
        undefined,
        { parentId: "Choose a top-level category of the same kind." },
        values,
      );
    }
    console.error("create_category failed", error.code);
    return formError(GENERIC, undefined, values);
  }
  revalidatePath("/transactions/categories");
  return formSuccess(`Category “${parsed.data.name}” added.`);
}

export async function archiveCategoryAction(formData: FormData): Promise<void> {
  const id = formData.get("id");
  if (typeof id !== "string") return;
  const ws = await personalWorkspaceFor("workspace.update_settings");
  if (!ws) return;
  const supabase = await createClient();
  const { error } = await supabase.rpc("archive_category", {
    p_workspace_id: ws,
    p_category_id: id,
  });
  if (error) console.error("archive_category failed", error.code);
  revalidatePath("/transactions/categories");
}
