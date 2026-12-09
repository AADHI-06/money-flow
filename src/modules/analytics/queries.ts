import "server-only";

import { paiseFromDb } from "@/lib/money/paise";
import { createClient } from "@/lib/supabase/server";

import type { Bucket, CategoryAmount, FlowRow, NetWorthPoint, Period } from "./model";

/*
 * Analytics reads (ADR 0009 §2). Every function is SECURITY INVOKER, so RLS
 * limits it to workspaces the user is an active member of; callers pass a
 * scope from loadScope(). Amounts come back as text and become bigint here.
 */

export async function getFlows(
  workspaceId: string,
  period: Period,
  bucket: Bucket,
): Promise<FlowRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("analytics_flows", {
    p_workspace_id: workspaceId,
    p_from: period.from,
    p_to: period.to,
    p_bucket: bucket,
  });
  if (error) throw new Error("Failed to load cash flow");
  return data.map((r) => ({
    bucketStart: r.bucket_start,
    incomePaise: paiseFromDb(r.income_paise),
    expensePaise: paiseFromDb(r.expense_paise),
    investmentGainPaise: paiseFromDb(r.investment_gain_paise),
  }));
}

export async function getCategoryAmounts(
  workspaceId: string,
  period: Period,
): Promise<CategoryAmount[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("analytics_by_category", {
    p_workspace_id: workspaceId,
    p_from: period.from,
    p_to: period.to,
  });
  if (error) throw new Error("Failed to load categories");
  return data.map((r) => ({
    kind: r.kind === "income" ? "income" : "expense",
    // NULL means uncategorised; the generated types omit nullability.
    categoryId: (r.category_id as string | null) ?? null,
    amountPaise: paiseFromDb(r.amount_paise),
  }));
}

export interface AccountAmount {
  /** Null when no account of this space was involved (e.g. another member paid). */
  accountId: string | null;
  incomePaise: bigint;
  expensePaise: bigint;
}

export async function getAccountAmounts(
  workspaceId: string,
  period: Period,
): Promise<AccountAmount[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("analytics_by_account", {
    p_workspace_id: workspaceId,
    p_from: period.from,
    p_to: period.to,
  });
  if (error) throw new Error("Failed to load accounts");
  return data.map((r) => ({
    accountId: (r.account_id as string | null) ?? null,
    incomePaise: paiseFromDb(r.income_paise),
    expensePaise: paiseFromDb(r.expense_paise),
  }));
}

export async function getNetWorthSeries(
  workspaceId: string,
  period: Period,
): Promise<NetWorthPoint[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("net_worth_series", {
    p_workspace_id: workspaceId,
    p_from: period.from,
    p_to: period.to,
  });
  if (error) throw new Error("Failed to load net worth");
  return data.map((r) => ({
    monthEnd: r.month_end,
    bankPaise: paiseFromDb(r.bank_paise),
    cashPaise: paiseFromDb(r.cash_paise),
    investmentsPaise: paiseFromDb(r.investments_paise),
    otherAssetsPaise: paiseFromDb(r.other_assets_paise),
    liabilitiesPaise: paiseFromDb(r.liabilities_paise),
    netWorthPaise: paiseFromDb(r.net_worth_paise),
    investmentsMarketPaise: paiseFromDb(r.investments_market_paise),
    netWorthMarketPaise: paiseFromDb(r.net_worth_market_paise),
  }));
}
