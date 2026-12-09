import "server-only";

import { type CsvCell, paiseToCsvNumber, toCsv } from "@/lib/csv/export";
import { paiseFromDb, type Paise } from "@/lib/money/paise";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { listAccounts } from "@/modules/accounts/queries";
import { EVENT_LABELS, type EventType } from "@/modules/transactions/model";
import { listCategories } from "@/modules/transactions/queries";
import { logEvent } from "@/lib/log";

/*
 * Transactions CSV export (ADR 0008 §7). Runs as the signed-in user, so RLS
 * limits it to the workspace's own ledger: a shared export never includes
 * anyone's Personal side. One line per journal.
 */

export const MAX_EXPORT_ROWS = 10_000;
const PAGE = 1000;

export const EXPORT_HEADER = [
  "Date",
  "Type",
  "Description",
  "From account",
  "To account",
  "Category",
  "Amount (INR)",
  "Status",
  "Transaction ID",
] as const;

interface Journal {
  id: string;
  effective_date: string;
  description: string | null;
  event_type: EventType;
  status: "posted" | "reversed";
  amount_paise: string | null;
}

interface Line {
  journal_id: string;
  side: "debit" | "credit";
  amount_paise: string | number;
  account_id: string | null;
  nominal: string | null;
  category_id: string | null;
}

/**
 * Signed amount from the workspace's point of view: income and expense lines
 * decide the sign (money out negative; a refund or reversal of an expense is
 * positive). Journals with neither (transfers, card payments, contributions)
 * show their total as a positive amount; the type column says what they are.
 */
export function exportAmount(
  lines: readonly Pick<Line, "side" | "amount_paise" | "nominal">[],
  total: Paise,
): Paise {
  let net = 0n;
  for (const l of lines) {
    const amount = paiseFromDb(l.amount_paise);
    if (l.nominal === "income") net += l.side === "credit" ? amount : -amount;
    if (l.nominal === "expense") net += l.side === "debit" ? -amount : amount;
  }
  return net !== 0n ? net : total;
}

export type ExportResult =
  { ok: true; csv: string; rows: number } | { ok: false; reason: "too_many" | "failed" };

export async function exportTransactions(
  workspaceId: string,
  from: string,
  to: string,
): Promise<ExportResult> {
  const supabase = await createClient();

  const { count, error: countError } = await supabase
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId)
    .gte("effective_date", from)
    .lte("effective_date", to);
  if (countError) return { ok: false, reason: "failed" };
  if ((count ?? 0) > MAX_EXPORT_ROWS) return { ok: false, reason: "too_many" };

  const journals: Journal[] = [];
  for (let start = 0; start < MAX_EXPORT_ROWS; start += PAGE) {
    const { data, error } = await supabase
      .from("transactions")
      .select("id, effective_date, description, event_type, status, amount_paise")
      .eq("workspace_id", workspaceId)
      .gte("effective_date", from)
      .lte("effective_date", to)
      .order("effective_date", { ascending: true })
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(start, start + PAGE - 1);
    if (error) return { ok: false, reason: "failed" };
    journals.push(...(data as Journal[]));
    if (data.length < PAGE) break;
  }

  const lines = new Map<string, Line[]>();
  for (let start = 0; ; start += PAGE) {
    const { data, error } = await supabase
      .from("ledger_entries")
      .select(
        "journal_id, line_no, side, amount_paise, account_id, nominal, category_id, journal_entries!inner(effective_date)",
      )
      .eq("workspace_id", workspaceId)
      .gte("journal_entries.effective_date", from)
      .lte("journal_entries.effective_date", to)
      .order("journal_id", { ascending: true })
      .order("line_no", { ascending: true })
      .range(start, start + PAGE - 1);
    if (error) return { ok: false, reason: "failed" };
    for (const l of data as unknown as Line[]) {
      const list = lines.get(l.journal_id) ?? [];
      list.push(l);
      lines.set(l.journal_id, list);
    }
    if (data.length < PAGE) break;
  }

  const [accounts, categories] = await Promise.all([
    listAccounts(workspaceId),
    listCategories(workspaceId),
  ]);
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const names = (ls: Line[], side: Line["side"]) =>
    [
      ...new Set(
        ls
          .filter((l) => l.side === side && l.account_id)
          .map((l) => accountName.get(l.account_id!) ?? "Account"),
      ),
    ].join("; ") || null;

  const rows: CsvCell[][] = [[...EXPORT_HEADER]];
  for (const j of journals) {
    const ls = lines.get(j.id) ?? [];
    const category = ls.find((l) => l.category_id)?.category_id;
    rows.push([
      j.effective_date,
      EVENT_LABELS[j.event_type] ?? j.event_type,
      j.description,
      names(ls, "credit"),
      names(ls, "debit"),
      category ? (categoryName.get(category) ?? null) : null,
      { number: paiseToCsvNumber(exportAmount(ls, paiseFromDb(j.amount_paise))) },
      j.status === "posted" ? "Posted" : "Reversed",
      j.id,
    ]);
  }
  return { ok: true, csv: toCsv(rows), rows: journals.length };
}

/**
 * Records the export in the workspace's audit log (no financial payload).
 * The audit table has no client write grant, so this uses the service role
 * after the caller's membership has been verified.
 */
export async function auditExport(
  workspaceId: string,
  actorId: string,
  meta: { rows: number; from: string; to: string; report?: string } | { files: number },
  action:
    | "export.transactions"
    | "export.analytics"
    | "export.personal_data" = "export.transactions",
): Promise<void> {
  try {
    const { error } = await createAdminClient().from("audit_logs").insert({
      workspace_id: workspaceId,
      actor_id: actorId,
      action,
      entity_type: "workspace",
      entity_id: workspaceId,
      metadata: meta,
    });
    if (error) logEvent("error", "export audit failed", { code: error.code });
  } catch {
    logEvent("error", "export audit failed");
  }
}
