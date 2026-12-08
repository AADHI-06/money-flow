import "server-only";

import { cache } from "react";

import { type Paise, paiseFromDb } from "@/lib/money/paise";
import { createClient } from "@/lib/supabase/server";

import { type AccountType, summarizeBalances, type BalanceSummary } from "./model";

export interface AccountView {
  id: string;
  name: string;
  type: AccountType;
  status: "active" | "archived";
  institutionLabel: string | null;
  creditLimitPaise: Paise | null;
  balancePaise: Paise;
}

export interface InstrumentView {
  id: string;
  type: "upi" | "debit_card" | "other";
  label: string;
  last4: string | null;
  linkedAccountId: string;
}

/**
 * Accounts with ledger-derived balances for a workspace. Runs as the user, so
 * RLS limits results to workspaces they are an active member of. Callers must
 * have verified membership (checkWorkspaceMembership) for the workspace id.
 */
export const listAccounts = cache(async (workspaceId: string): Promise<AccountView[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("account_balances")
    .select(
      "account_id, name, type, status, institution_label, credit_limit_paise, balance_paise",
    )
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: true });

  if (error) throw new Error("Failed to load accounts");

  return data.map((row) => ({
    id: row.account_id,
    name: row.name,
    type: row.type,
    status: row.status,
    institutionLabel: row.institution_label,
    creditLimitPaise:
      row.credit_limit_paise === null ? null : paiseFromDb(row.credit_limit_paise),
    balancePaise: paiseFromDb(row.balance_paise),
  }));
});

export const listInstruments = cache(
  async (workspaceId: string): Promise<InstrumentView[]> => {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("payment_instruments")
      .select("id, type, label, last4, linked_account_id")
      .eq("workspace_id", workspaceId)
      .eq("status", "active")
      .order("created_at", { ascending: true });

    if (error) throw new Error("Failed to load payment methods");

    return data.map((row) => ({
      id: row.id,
      type: row.type,
      label: row.label,
      last4: row.last4,
      linkedAccountId: row.linked_account_id,
    }));
  },
);

/** Balance summary using the frozen definitions; includes archived accounts' balances. */
export async function getBalanceSummary(workspaceId: string): Promise<{
  summary: BalanceSummary;
  accountCount: number;
}> {
  const accounts = await listAccounts(workspaceId);
  return {
    summary: summarizeBalances(accounts),
    accountCount: accounts.filter((a) => a.status === "active").length,
  };
}
