import "server-only";

import { paiseFromDb, type Paise } from "@/lib/money/paise";
import { createClient } from "@/lib/supabase/server";

import { type ImportRowKind, type SavedMapping, savedMappingSchema } from "./schemas";
import { logEvent } from "@/lib/log";

/*
 * Read side of CSV imports (ADR 0008 §4). Runs as the signed-in user, so RLS
 * limits results to the caller's workspaces.
 */

export type ImportStatus = "draft" | "committed" | "cancelled" | "reversed";
export type ImportRowStatus = "ready" | "duplicate" | "invalid";

export interface ImportView {
  id: string;
  accountId: string;
  fileName: string;
  fingerprint: string;
  status: ImportStatus;
  rowCount: number;
  importedCount: number;
  skippedCount: number;
  rejectedCount: number;
  createdAt: string;
  committedAt: string | null;
  reversedAt: string | null;
}

export interface ImportRowView {
  rowNo: number;
  effectiveDate: string | null;
  amountPaise: Paise | null;
  description: string | null;
  categoryId: string | null;
  categoryNote: string | null;
  kind: ImportRowKind;
  counterAccountId: string | null;
  status: ImportRowStatus;
  include: boolean;
  errors: string[];
  duplicateOf: string | null;
  duplicateOfRow: number | null;
  journalId: string | null;
}

const BATCH_COLUMNS =
  "id, account_id, file_name, fingerprint, status, row_count, imported_count, skipped_count, rejected_count, created_at, committed_at, reversed_at";

type BatchRow = {
  id: string;
  account_id: string;
  file_name: string;
  fingerprint: string;
  status: ImportStatus;
  row_count: number;
  imported_count: number;
  skipped_count: number;
  rejected_count: number;
  created_at: string;
  committed_at: string | null;
  reversed_at: string | null;
};

function toView(b: BatchRow): ImportView {
  return {
    id: b.id,
    accountId: b.account_id,
    fileName: b.file_name,
    fingerprint: b.fingerprint,
    status: b.status,
    rowCount: b.row_count,
    importedCount: b.imported_count,
    skippedCount: b.skipped_count,
    rejectedCount: b.rejected_count,
    createdAt: b.created_at,
    committedAt: b.committed_at,
    reversedAt: b.reversed_at,
  };
}

export async function listImports(
  workspaceId: string,
  limit = 50,
): Promise<ImportView[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("import_batches")
    .select(BATCH_COLUMNS)
    .eq("workspace_id", workspaceId)
    .neq("status", "cancelled")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error("Failed to load imports");
  return (data as BatchRow[]).map(toView);
}

export async function getImport(
  workspaceId: string,
  importId: string,
): Promise<ImportView | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("import_batches")
    .select(BATCH_COLUMNS)
    .eq("workspace_id", workspaceId)
    .eq("id", importId)
    .maybeSingle();
  if (error) throw new Error("Failed to load import");
  return data ? toView(data as BatchRow) : null;
}

/** All rows of a batch (at most 2000), paged past the API's row cap. */
export async function listImportRows(importId: string): Promise<ImportRowView[]> {
  const supabase = await createClient();
  const out: ImportRowView[] = [];
  const PAGE = 1000;
  for (let from = 0; from < 2000; from += PAGE) {
    const { data, error } = await supabase
      .from("import_rows")
      .select(
        "row_no, effective_date, amount_paise, description, category_id, category_note, kind, counter_account_id, status, include, errors, duplicate_of, duplicate_of_row, journal_id",
      )
      .eq("batch_id", importId)
      .order("row_no", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error("Failed to load import rows");
    for (const r of data) {
      out.push({
        rowNo: r.row_no,
        effectiveDate: r.effective_date,
        amountPaise: r.amount_paise === null ? null : paiseFromDb(r.amount_paise),
        description: r.description,
        categoryId: r.category_id,
        categoryNote: r.category_note,
        kind: r.kind,
        counterAccountId: r.counter_account_id,
        status: r.status,
        include: r.include,
        errors: r.errors,
        duplicateOf: r.duplicate_of,
        duplicateOfRow: r.duplicate_of_row,
        journalId: r.journal_id,
      });
    }
    if (data.length < PAGE) break;
  }
  return out;
}

/** The column mapping remembered for an account, if it fits these headers. */
export async function savedMapping(
  accountId: string,
  headers: readonly string[],
): Promise<SavedMapping | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("account_import_mappings")
    .select("mapping")
    .eq("account_id", accountId)
    .maybeSingle();
  if (error || !data) return null;
  const parsed = savedMappingSchema.safeParse(data.mapping);
  if (!parsed.success) return null;
  const same =
    parsed.data.headers.length === headers.length &&
    parsed.data.headers.every((h, i) => h === headers[i]);
  return same ? parsed.data : null;
}

/** When the same file was last imported into this account, if ever. */
export async function previousImportOf(
  batch: Pick<ImportView, "id" | "accountId" | "fingerprint">,
): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("import_batches")
    .select("committed_at")
    .eq("account_id", batch.accountId)
    .eq("fingerprint", batch.fingerprint)
    .in("status", ["committed", "reversed"])
    .neq("id", batch.id)
    .order("committed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return data.committed_at;
}

/**
 * Deletes this workspace's drafts and cancelled imports older than 7 days
 * (ADR 0008 §4). Called when an owner or admin opens the imports page;
 * failures are ignored, the page still loads.
 */
export async function purgeStaleImports(workspaceId: string): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("purge_stale_imports", {
    p_workspace_id: workspaceId,
  });
  if (error) logEvent("error", "purge_stale_imports failed", { code: error.code });
}
