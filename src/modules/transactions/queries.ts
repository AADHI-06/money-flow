import "server-only";

import { cache } from "react";

import { type Paise, paiseFromDb } from "@/lib/money/paise";
import { createClient } from "@/lib/supabase/server";

import type { EventType } from "./model";
import { escapeLike, PAGE_SIZE, type TransactionFilters } from "./schemas";

/*
 * Transaction read models. All queries run as the signed-in user, so RLS
 * limits results; callers verify workspace membership first.
 */

export interface TransactionRow {
  id: string;
  effectiveDate: string;
  description: string | null;
  eventType: EventType;
  status: "posted" | "reversed";
  amountPaise: Paise;
  accountIds: string[];
  categoryId: string | null;
  reversalOf: string | null;
  refundOf: string | null;
}

export interface CategoryView {
  id: string;
  name: string;
  kind: "income" | "expense";
  parentId: string | null;
  isSystem: boolean;
  status: "active" | "archived";
}

const TX_COLUMNS =
  "id, effective_date, description, event_type, status, amount_paise, account_ids, category_id, reversal_of, refund_of";

type TxDbRow = {
  id: string;
  effective_date: string;
  description: string | null;
  event_type: EventType;
  status: "posted" | "reversed";
  amount_paise: string | null;
  account_ids: string[] | null;
  category_id: string | null;
  reversal_of: string | null;
  refund_of: string | null;
};

function toRow(r: TxDbRow): TransactionRow {
  return {
    id: r.id,
    effectiveDate: r.effective_date,
    description: r.description,
    eventType: r.event_type,
    status: r.status,
    amountPaise: paiseFromDb(r.amount_paise),
    accountIds: r.account_ids ?? [],
    categoryId: r.category_id,
    reversalOf: r.reversal_of,
    refundOf: r.refund_of,
  };
}

export async function listTransactions(
  workspaceId: string,
  filters: TransactionFilters,
): Promise<{ rows: TransactionRow[]; total: number; page: number; pageCount: number }> {
  const page = filters.page ?? 1;
  const supabase = await createClient();
  let query = supabase
    .from("transactions")
    .select(TX_COLUMNS, { count: "exact" })
    .eq("workspace_id", workspaceId);

  if (filters.q) query = query.ilike("description", `%${escapeLike(filters.q)}%`);
  if (filters.type) query = query.eq("event_type", filters.type);
  if (filters.account) query = query.contains("account_ids", [filters.account]);
  if (filters.category) query = query.eq("category_id", filters.category);
  if (filters.from) query = query.gte("effective_date", filters.from);
  if (filters.to) query = query.lte("effective_date", filters.to);

  const fromIndex = (page - 1) * PAGE_SIZE;
  const { data, error, count } = await query
    .order("effective_date", { ascending: false })
    .order("created_at", { ascending: false })
    .range(fromIndex, fromIndex + PAGE_SIZE - 1);

  if (error) throw new Error("Failed to load transactions");
  const total = count ?? 0;
  return {
    rows: (data as TxDbRow[]).map(toRow),
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
  };
}

export async function recentTransactions(workspaceId: string, limit = 5) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("transactions")
    .select(TX_COLUMNS)
    .eq("workspace_id", workspaceId)
    .neq("event_type", "opening_balance")
    .order("effective_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error("Failed to load transactions");
  return (data as TxDbRow[]).map(toRow);
}

export interface TransactionLine {
  lineNo: number;
  side: "debit" | "credit";
  amountPaise: Paise;
  accountId: string | null;
  nominal: string | null;
  categoryId: string | null;
  /** The contributing member, on member_contribution lines only. */
  memberId: string | null;
}

export interface TransactionDetail extends TransactionRow {
  reason: string | null;
  reversedBy: string | null;
  paymentInstrumentId: string | null;
  lines: TransactionLine[];
  refunds: TransactionRow[];
  refundablePaise: Paise;
}

export async function getTransaction(
  workspaceId: string,
  id: string,
): Promise<TransactionDetail | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("transactions")
    .select(`${TX_COLUMNS}, reason, reversed_by, payment_instrument_id`)
    .eq("workspace_id", workspaceId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("Failed to load transaction");
  if (!data) return null;

  const [linesRes, refundsRes] = await Promise.all([
    supabase
      .from("ledger_entries")
      .select("line_no, side, amount_paise, account_id, nominal, category_id, member_id")
      .eq("journal_id", id)
      .order("line_no"),
    supabase
      .from("transactions")
      .select(TX_COLUMNS)
      .eq("workspace_id", workspaceId)
      .eq("refund_of", id)
      .order("created_at"),
  ]);
  if (linesRes.error || refundsRes.error) throw new Error("Failed to load transaction");

  const lines: TransactionLine[] = linesRes.data.map((l) => ({
    lineNo: l.line_no,
    side: l.side,
    amountPaise: paiseFromDb(l.amount_paise),
    accountId: l.account_id,
    nominal: l.nominal,
    categoryId: l.category_id,
    memberId: l.member_id,
  }));
  const refunds = (refundsRes.data as TxDbRow[]).map(toRow);
  const expenseTotal = lines
    .filter((l) => l.nominal === "expense" && l.side === "debit")
    .reduce((s, l) => s + l.amountPaise, 0n);
  const refunded = refunds
    .filter((r) => r.status === "posted")
    .reduce((s, r) => s + r.amountPaise, 0n);

  const row = data as TxDbRow & {
    reason: string | null;
    reversed_by: string | null;
    payment_instrument_id: string | null;
  };
  return {
    ...toRow(row),
    reason: row.reason,
    reversedBy: row.reversed_by,
    paymentInstrumentId: row.payment_instrument_id,
    lines,
    refunds,
    refundablePaise: expenseTotal - refunded,
  };
}

export const listCategories = cache(
  async (workspaceId: string): Promise<CategoryView[]> => {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("categories")
      .select("id, name, kind, parent_id, workspace_id, status")
      .or(`workspace_id.is.null,workspace_id.eq.${workspaceId}`)
      .order("name");
    if (error) throw new Error("Failed to load categories");
    return data.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      parentId: c.parent_id,
      isSystem: c.workspace_id === null,
      status: c.status,
    }));
  },
);

export interface MonthFlow {
  month: string;
  incomePaise: Paise;
  expensePaise: Paise;
}

export async function cashFlowByMonth(
  workspaceId: string,
  from: string,
  to: string,
): Promise<MonthFlow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("cash_flow_by_month", {
    p_workspace_id: workspaceId,
    p_from: from,
    p_to: to,
  });
  if (error) throw new Error("Failed to load cash flow");
  return data.map((r) => ({
    month: r.month,
    incomePaise: paiseFromDb(r.income_paise),
    expensePaise: paiseFromDb(r.expense_paise),
  }));
}

export interface CategoryTotal {
  categoryId: string | null;
  name: string;
  amountPaise: Paise;
}

export async function totalsByCategory(
  workspaceId: string,
  from: string,
  to: string,
  kind: "income" | "expense" = "expense",
): Promise<CategoryTotal[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("totals_by_category", {
    p_workspace_id: workspaceId,
    p_from: from,
    p_to: to,
    p_kind: kind,
  });
  if (error) throw new Error("Failed to load category totals");
  return data.map((r) => ({
    categoryId: r.category_id,
    name: r.category_name ?? "Uncategorized",
    amountPaise: paiseFromDb(r.amount_paise),
  }));
}
