import "server-only";

import { type Paise, paiseFromDb } from "@/lib/money/paise";
import { type MicroUnits, unitsFromDb } from "@/lib/money/units";
import { createClient } from "@/lib/supabase/server";
import type { HoldingView } from "./model";

export type { HoldingView } from "./model";

/*
 * Read side of holdings (ADR 0009 §1). Units and cost are derived by
 * holding_positions (SECURITY INVOKER) from tagged journals still posted,
 * so reversed entries drop out by themselves. Valuations are memo values:
 * the ledger, and every balance, stays at cost (Q1).
 */

export async function listHoldings(workspaceId: string): Promise<HoldingView[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("holding_positions", {
    p_workspace_id: workspaceId,
  });
  if (error) throw new Error("Failed to load holdings");
  return data.map((h) => ({
    id: h.holding_id,
    accountId: h.account_id,
    name: h.name,
    assetClass: h.asset_class,
    status: h.status,
    unitsMicro: unitsFromDb(h.units_micro),
    costPaise: paiseFromDb(h.cost_paise),
    firstBoughtOn: h.first_bought_on,
    realizedPaise: paiseFromDb(h.realized_paise),
    incomePaise: paiseFromDb(h.income_paise),
    valuationPaise: h.valuation_paise === null ? null : paiseFromDb(h.valuation_paise),
    valuedOn: h.valued_on,
  }));
}

export async function getHolding(workspaceId: string, holdingId: string) {
  return (await listHoldings(workspaceId)).find((h) => h.id === holdingId) ?? null;
}

export type HoldingEntryKind = "buy" | "sell" | "income" | "adjustment";

export interface HoldingEntry {
  id: string;
  kind: HoldingEntryKind;
  journalId: string | null;
  unitsMicro: MicroUnits;
  /** buy: cost added; sell: cost of units sold; income: amount. */
  amountPaise: Paise;
  feesPaise: Paise;
  proceedsPaise: Paise;
  reason: string | null;
  date: string;
  description: string | null;
  createdBy: string;
  reversed: boolean;
}

export async function listHoldingEntries(
  workspaceId: string,
  holdingId: string,
  limit = 200,
): Promise<HoldingEntry[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("investment_transactions")
    .select(
      "id, kind, journal_id, units_micro, amount_paise, fees_paise, proceeds_paise, reason, effective_date, created_by, created_at, journal_entries (description, status)",
    )
    .eq("workspace_id", workspaceId)
    .eq("holding_id", holdingId)
    .order("effective_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error("Failed to load holding history");
  return data.map((e) => ({
    id: e.id,
    kind: e.kind,
    journalId: e.journal_id,
    unitsMicro: unitsFromDb(e.units_micro),
    amountPaise: paiseFromDb(e.amount_paise),
    feesPaise: paiseFromDb(e.fees_paise),
    proceedsPaise: paiseFromDb(e.proceeds_paise),
    reason: e.reason,
    date: e.effective_date,
    description: e.journal_entries?.description ?? null,
    createdBy: e.created_by,
    reversed: e.journal_entries?.status === "reversed",
  }));
}

export interface Valuation {
  id: string;
  valuedOn: string;
  valuePaise: Paise;
  createdBy: string;
}

export async function listValuations(
  workspaceId: string,
  holdingId: string,
  limit = 50,
): Promise<Valuation[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("investment_valuations")
    .select("id, valued_on, value_paise, created_by, created_at")
    .eq("workspace_id", workspaceId)
    .eq("holding_id", holdingId)
    .order("valued_on", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error("Failed to load valuations");
  return data.map((v) => ({
    id: v.id,
    valuedOn: v.valued_on,
    valuePaise: paiseFromDb(v.value_paise),
    createdBy: v.created_by,
  }));
}
