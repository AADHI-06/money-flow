import "server-only";

import type { SplitMethod } from "@/lib/money/splits";
import { paiseFromDb, type Paise } from "@/lib/money/paise";
import { createClient } from "@/lib/supabase/server";

/*
 * Read side of splits and settlements (ADR 0006 §4). Balances are derived by
 * SECURITY INVOKER functions, so RLS limits every query to active members.
 */

export interface MemberBalance {
  memberId: string;
  paidPaise: Paise;
  sharePaise: Paise;
  settledOutPaise: Paise;
  settledInPaise: Paise;
  /** Positive: others owe this member. */
  netPaise: Paise;
}

export async function memberBalances(workspaceId: string): Promise<MemberBalance[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("member_balances", {
    p_workspace_id: workspaceId,
  });
  if (error) throw new Error("Failed to load balances");
  return data.map((r) => ({
    memberId: r.member_id,
    paidPaise: paiseFromDb(r.paid_paise),
    sharePaise: paiseFromDb(r.share_paise),
    settledOutPaise: paiseFromDb(r.settled_out_paise),
    settledInPaise: paiseFromDb(r.settled_in_paise),
    netPaise: paiseFromDb(r.net_paise),
  }));
}

export interface PairBalance {
  debtorId: string;
  creditorId: string;
  amountPaise: Paise;
}

/** Who owes whom, netted per pair. */
export async function pairwiseBalances(workspaceId: string): Promise<PairBalance[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("pairwise_balances", {
    p_workspace_id: workspaceId,
  });
  if (error) throw new Error("Failed to load balances");
  return data.map((r) => ({
    debtorId: r.debtor_id,
    creditorId: r.creditor_id,
    amountPaise: paiseFromDb(r.amount_paise),
  }));
}

export interface SettlementView {
  id: string;
  fromId: string;
  toId: string;
  amountPaise: Paise;
  date: string;
  note: string | null;
  status: "posted" | "reversed";
  reason: string | null;
  createdBy: string;
}

export async function listSettlements(
  workspaceId: string,
  limit = 50,
): Promise<SettlementView[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("settlements")
    .select(
      "id, from_id, to_id, amount_paise, effective_date, note, status, reason, created_by",
    )
    .eq("workspace_id", workspaceId)
    .order("effective_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error("Failed to load settlements");
  return data.map((s) => ({
    id: s.id,
    fromId: s.from_id,
    toId: s.to_id,
    amountPaise: paiseFromDb(s.amount_paise),
    date: s.effective_date,
    note: s.note,
    status: s.status,
    reason: s.reason,
    createdBy: s.created_by,
  }));
}

/**
 * Settlements whose Personal side the current user has already linked.
 * Their own Personal journals are visible to them only.
 */
export async function myLinkedSettlementIds(
  personalWorkspaceId: string,
  settlementIds: string[],
): Promise<Set<string>> {
  if (settlementIds.length === 0) return new Set();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("journal_entries")
    .select("linked_settlement_id")
    .eq("workspace_id", personalWorkspaceId)
    .eq("status", "posted")
    .in("linked_settlement_id", settlementIds);
  if (error) throw new Error("Failed to load settlements");
  return new Set(data.map((j) => j.linked_settlement_id).filter((v) => v !== null));
}

export interface SplitView {
  id: string;
  payerId: string;
  method: SplitMethod;
  totalPaise: Paise;
  status: "active" | "void";
  createdBy: string;
  shares: { memberId: string; sharePaise: Paise; inputValue: bigint | null }[];
}

/** The split of a shared expense journal, if it has one. */
export async function getSplitForJournal(
  workspaceId: string,
  journalId: string,
): Promise<SplitView | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("expense_splits")
    .select(
      "id, payer_id, method, total_paise, status, created_by, split_participants(member_id, share_paise, input_value, position)",
    )
    .eq("workspace_id", workspaceId)
    .eq("journal_id", journalId)
    .maybeSingle();
  if (error) throw new Error("Failed to load the split");
  if (!data) return null;
  return {
    id: data.id,
    payerId: data.payer_id,
    method: data.method,
    totalPaise: paiseFromDb(data.total_paise),
    status: data.status,
    createdBy: data.created_by,
    shares: [...data.split_participants]
      .sort((a, b) => a.position - b.position)
      .map((p) => ({
        memberId: p.member_id,
        sharePaise: paiseFromDb(p.share_paise),
        inputValue: p.input_value === null ? null : BigInt(p.input_value),
      })),
  };
}

/** The user's share of active split expenses dated within a range. */
export async function myShareBetween(
  workspaceId: string,
  userId: string,
  from: string,
  to: string,
): Promise<Paise> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("split_participants")
    .select(
      "share_paise, expense_splits!inner(status, journal_entries!inner(effective_date))",
    )
    .eq("workspace_id", workspaceId)
    .eq("member_id", userId)
    .eq("expense_splits.status", "active")
    .gte("expense_splits.journal_entries.effective_date", from)
    .lte("expense_splits.journal_entries.effective_date", to);
  if (error) throw new Error("Failed to load your share");
  return data.reduce((sum, r) => sum + paiseFromDb(r.share_paise), 0n);
}
