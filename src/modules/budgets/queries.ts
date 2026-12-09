import "server-only";

import { type BudgetState, isBudgetState } from "@/lib/money/budgets";
import { paiseFromDb, type Paise } from "@/lib/money/paise";
import { createClient } from "@/lib/supabase/server";

/*
 * Read side of budgets (ADR 0007 §2). Spending comes from budget_progress, a
 * SECURITY INVOKER function over the ledger, so RLS applies and the budgets
 * page and dashboard card always agree.
 */

export interface BudgetView {
  id: string;
  name: string;
  period: "monthly" | "custom";
  startsOn: string;
  endsOn: string | null;
  overallLimitPaise: Paise | null;
  warnAtPercent: number;
  status: "active" | "archived";
  limits: { categoryId: string; limitPaise: Paise }[];
}

export async function listBudgets(
  workspaceId: string,
  { includeArchived = false }: { includeArchived?: boolean } = {},
): Promise<BudgetView[]> {
  const supabase = await createClient();
  let query = supabase
    .from("budgets")
    .select(
      "id, name, period, starts_on, ends_on, overall_limit_paise, warn_at_percent, status, budget_categories (category_id, limit_paise)",
    )
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: true });
  if (!includeArchived) query = query.eq("status", "active");
  const { data, error } = await query;
  if (error) throw new Error("Failed to load budgets");
  return data.map((b) => ({
    id: b.id,
    name: b.name,
    period: b.period,
    startsOn: b.starts_on,
    endsOn: b.ends_on,
    overallLimitPaise:
      b.overall_limit_paise === null ? null : paiseFromDb(b.overall_limit_paise),
    warnAtPercent: b.warn_at_percent,
    status: b.status,
    limits: b.budget_categories.map((c) => ({
      categoryId: c.category_id,
      limitPaise: paiseFromDb(c.limit_paise),
    })),
  }));
}

export async function getBudget(
  workspaceId: string,
  budgetId: string,
): Promise<BudgetView | null> {
  const all = await listBudgets(workspaceId, { includeArchived: true });
  return all.find((b) => b.id === budgetId) ?? null;
}

export interface ProgressLine {
  /** null: the overall row. */
  categoryId: string | null;
  /** null: no limit (an overall row of a budget without an overall limit). */
  limitPaise: Paise | null;
  usedPaise: Paise;
  remainingPaise: Paise | null;
  utilizationBp: number | null;
  state: BudgetState | null;
}

export interface BudgetProgress {
  periodStart: string;
  periodEnd: string;
  overall: ProgressLine;
  categories: ProgressLine[];
}

/**
 * Progress of the workspace's active budgets (or one budget, archived or
 * not) for the period containing `on`.
 */
export async function budgetProgress(
  workspaceId: string,
  on: string,
  budgetId?: string,
): Promise<Map<string, BudgetProgress>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("budget_progress", {
    p_workspace_id: workspaceId,
    p_on: on,
    ...(budgetId ? { p_budget_id: budgetId } : {}),
  });
  if (error) throw new Error("Failed to load budget progress");
  const out = new Map<string, BudgetProgress>();
  for (const r of data) {
    // Nullable columns: the generated types omit nullability.
    const limit = r.limit_paise as string | null;
    const line: ProgressLine = {
      categoryId: r.category_id as string | null,
      limitPaise: limit === null ? null : paiseFromDb(limit),
      usedPaise: paiseFromDb(r.used_paise),
      remainingPaise:
        (r.remaining_paise as string | null) === null
          ? null
          : paiseFromDb(r.remaining_paise),
      utilizationBp: r.utilization_bp as number | null,
      state: isBudgetState(r.state) ? r.state : null,
    };
    const entry = out.get(r.budget_id) ?? {
      periodStart: r.period_start,
      periodEnd: r.period_end,
      overall: line,
      categories: [],
    };
    if (line.categoryId === null) entry.overall = line;
    else entry.categories.push(line);
    out.set(r.budget_id, entry);
  }
  return out;
}
