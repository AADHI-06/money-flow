"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { fingerprintRows, readCsvFile, safeFileName } from "@/lib/csv/parse";
import {
  type ColumnMapping,
  MAX_DATA_ROWS,
  mappingErrors,
  normaliseRows,
  suggestMapping,
} from "@/lib/csv/statement";
import { createClient } from "@/lib/supabase/server";
import { listAccounts } from "@/modules/accounts/queries";
import { formError, type FormState } from "@/modules/auth/form-state";
import { consumeRateLimits } from "@/modules/auth/rate-limit";
import { requireUser } from "@/modules/auth/session";
import {
  scopeForAction,
  scopeHome,
  scopePath,
  type WorkspaceScope,
} from "@/modules/workspaces/scope";

import { friendlyImportError } from "./errors";
import { getImport, listImportRows, savedMapping } from "./queries";
import { readMapping, readReviewChanges, reverseImportSchema } from "./schemas";
import { logEvent } from "@/lib/log";

/*
 * CSV import actions (ADR 0008). Owners and admins import (§5); the role is
 * checked here and again in every database function. The file is read on the
 * server twice (preview, then create) and never stored.
 */

const GENERIC = "Something went wrong. Please try again.";
const NOT_ALLOWED = "Only owners and admins can import here.";
const BUSY = "Too many imports in the last hour. Please wait and try again.";
const LIMITER_DOWN = "Importing is temporarily unavailable. Please try again shortly.";
const IMPORT_TYPES = new Set(["bank", "cash", "other_asset", "credit_card"]);
const SAMPLE_ROWS = 5;

function failure(error: { message: string; code?: string } | null, fn: string) {
  const friendly = error ? friendlyImportError(error.message) : null;
  if (!friendly) logEvent("error", `${fn} failed`, { code: error?.code });
  return friendly ?? GENERIC;
}

function revalidateImports(scope: WorkspaceScope) {
  revalidatePath(scopePath(scope, "/imports"));
  revalidatePath(scopePath(scope, "/transactions"));
  revalidatePath(scopePath(scope, "/accounts"));
  revalidatePath(scopeHome(scope));
}

async function importAccount(scope: WorkspaceScope, accountId: string) {
  if (!z.uuid().safeParse(accountId).success) return null;
  const accounts = await listAccounts(scope.id);
  return (
    accounts.find(
      (a) => a.id === accountId && a.status === "active" && IMPORT_TYPES.has(a.type),
    ) ?? null
  );
}

function fileOf(formData: FormData): File | null {
  const file = formData.get("file");
  return file instanceof File && file.size > 0 ? file : null;
}

// ---------------------------------------------------------------------------
// Step 1 → 2: read the file and propose a mapping.
// ---------------------------------------------------------------------------
export type PreviewState =
  | { status: "idle" }
  | { status: "error"; message?: string; fieldErrors?: Record<string, string> }
  | {
      status: "ready";
      headers: string[];
      sample: string[][];
      columnCount: number;
      lineCount: number;
      mapping: ColumnMapping;
      remembered: boolean;
    };

export async function previewCsvAction(
  _prev: PreviewState,
  formData: FormData,
): Promise<PreviewState> {
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return { status: "error", message: NOT_ALLOWED };
  const accountId = String(formData.get("accountId") ?? "");
  const fieldErrors: Record<string, string> = {};
  const account = await importAccount(scope, accountId);
  if (!account) fieldErrors.accountId = "Choose the account this statement is for.";
  const file = fileOf(formData);
  if (!file) fieldErrors.file = "Choose a CSV file.";
  if (!account || !file) return { status: "error", fieldErrors };

  const read = await readCsvFile(file);
  if (!read.ok) return { status: "error", fieldErrors: { file: read.error } };

  const first = read.rows[0]!;
  const remembered = await savedMapping(account.id, first);
  const mapping: ColumnMapping = remembered
    ? {
        hasHeader: remembered.hasHeader,
        dateFormat: remembered.dateFormat,
        date: remembered.date,
        amountMode: remembered.amountMode,
        amount: remembered.amount,
        outIs: remembered.outIs,
        debit: remembered.debit,
        credit: remembered.credit,
        description: remembered.description,
        category: remembered.category,
      }
    : {
        ...suggestMapping(first),
        outIs: account.type === "credit_card" ? "positive" : "negative",
      };
  return {
    status: "ready",
    headers: first.map((h, i) => h.trim().slice(0, 40) || `Column ${i + 1}`),
    sample: read.rows.slice(0, SAMPLE_ROWS + 1).map((r) => r.map((c) => c.slice(0, 60))),
    columnCount: read.columnCount,
    lineCount: read.rows.length,
    mapping,
    remembered: remembered !== null,
  };
}

/** Mapping as stored with the batch; header names let it be reused next time. */
function storedMapping(mapping: ColumnMapping, firstRow: readonly string[]) {
  const headers = mapping.hasHeader ? firstRow.map((h) => h.slice(0, 40)) : [];
  const full = { ...mapping, headers };
  return JSON.stringify(full).length <= 1800 ? full : { ...mapping, headers: [] };
}

// ---------------------------------------------------------------------------
// Step 2 → 3: normalise with the mapping and store the batch for review.
// ---------------------------------------------------------------------------
export async function createImportAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return formError(NOT_ALLOWED);
  const account = await importAccount(scope, String(formData.get("accountId") ?? ""));
  if (!account) return formError("Choose the account this statement is for.");
  const file = fileOf(formData);
  if (!file) return formError("Choose the CSV file again.");
  const idempotencyKey = z
    .string()
    .min(8)
    .max(100)
    .safeParse(formData.get("idempotencyKey"));
  if (!idempotencyKey.success) return formError(GENERIC);

  const parsedMapping = readMapping(formData);
  if (!parsedMapping.ok) return formError(undefined, parsedMapping.errors);
  const mapping = parsedMapping.mapping;

  const read = await readCsvFile(file);
  if (!read.ok) return formError(read.error);
  const fieldErrors = mappingErrors(mapping, read.columnCount);
  if (Object.keys(fieldErrors).length > 0)
    return formError(undefined, fieldErrors as Record<string, string>);

  const rows = normaliseRows(read.rows, mapping);
  if (rows.length === 0) return formError("The file has no rows to import.");
  if (rows.length > MAX_DATA_ROWS)
    return formError(
      `The file has more than ${MAX_DATA_ROWS} rows. Split it and import each part.`,
    );
  if (rows.every((r) => r.errors.length > 0))
    return formError(
      "None of the rows could be read with these columns. Check the date format and the amount columns.",
    );

  const user = await requireUser();
  const limit = await consumeRateLimits([
    { rule: "import_create:user", identifier: user.id },
  ]);
  if (limit !== "allowed") return formError(limit === "limited" ? BUSY : LIMITER_DOWN);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_import", {
    p_workspace_id: scope.id,
    p_account_id: account.id,
    p_file_name: safeFileName(file.name),
    p_fingerprint: fingerprintRows(rows),
    p_mapping: storedMapping(mapping, read.rows[0]!),
    p_rows: rows,
    p_idempotency_key: idempotencyKey.data,
  });
  if (error || !data) return formError(failure(error, "create_import"));

  revalidatePath(scopePath(scope, "/imports"));
  redirect(scopePath(scope, `/imports/${data}`));
}

// ---------------------------------------------------------------------------
// Step 3: review choices, then commit.
// ---------------------------------------------------------------------------
export async function reviewImportAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return formError(NOT_ALLOWED);
  const importId = String(formData.get("importId") ?? "");
  if (!z.uuid().safeParse(importId).success) return formError(GENERIC);
  const batch = await getImport(scope.id, importId);
  if (!batch) return formError("This import was not found.");
  if (batch.status !== "draft") return formError("This import can no longer be changed.");

  const rows = await listImportRows(importId);
  const changes = readReviewChanges(formData, rows);
  if (!changes.ok) return formError(changes.error);

  const supabase = await createClient();
  if (changes.changes.length > 0) {
    const { error } = await supabase.rpc("update_import_rows", {
      p_workspace_id: scope.id,
      p_batch_id: importId,
      p_changes: changes.changes,
    });
    if (error) return formError(failure(error, "update_import_rows"));
  }

  if (formData.get("intent") !== "commit") {
    revalidatePath(scopePath(scope, `/imports/${importId}`));
    return { status: "success", message: "Your choices are saved." };
  }

  const key = z.string().min(8).max(100).safeParse(formData.get("idempotencyKey"));
  if (!key.success) return formError(GENERIC);
  const { error } = await supabase.rpc("commit_import", {
    p_workspace_id: scope.id,
    p_batch_id: importId,
    p_idempotency_key: key.data,
  });
  if (error) return formError(failure(error, "commit_import"));

  revalidateImports(scope);
  redirect(scopePath(scope, `/imports/${importId}?imported=1`));
}

export async function cancelImportAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return formError(NOT_ALLOWED);
  const importId = String(formData.get("importId") ?? "");
  if (!z.uuid().safeParse(importId).success) return formError(GENERIC);
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_import", {
    p_workspace_id: scope.id,
    p_batch_id: importId,
  });
  if (error) return formError(failure(error, "cancel_import"));
  revalidatePath(scopePath(scope, "/imports"));
  redirect(scopePath(scope, "/imports?cancelled=1"));
}

export async function reverseImportAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = { reason: String(formData.get("reason") ?? "") };
  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope) return formError(NOT_ALLOWED, undefined, values);
  const importId = String(formData.get("importId") ?? "");
  if (!z.uuid().safeParse(importId).success) return formError(GENERIC, undefined, values);
  const parsed = reverseImportSchema.safeParse(values);
  if (!parsed.success)
    return formError(
      undefined,
      { reason: parsed.error.issues[0]?.message ?? "Give a reason." },
      values,
    );

  const supabase = await createClient();
  const { error } = await supabase.rpc("reverse_import", {
    p_workspace_id: scope.id,
    p_batch_id: importId,
    p_reason: parsed.data.reason,
  });
  if (error) return formError(failure(error, "reverse_import"), undefined, values);
  revalidateImports(scope);
  redirect(scopePath(scope, `/imports/${importId}?reversed=1`));
}
