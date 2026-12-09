import "server-only";

import { paiseFromDb, type Paise } from "@/lib/money/paise";
import { createClient } from "@/lib/supabase/server";

/*
 * Read side of savings goals (ADR 0007 §3). Progress is derived by
 * savings_goal_progress (SECURITY INVOKER): deposits minus withdrawals on
 * journals still posted, so reversed transfers drop out by themselves.
 */

export type GoalStatus = "active" | "completed" | "archived";

export interface GoalView {
  id: string;
  name: string;
  targetPaise: Paise;
  targetDate: string | null;
  accountId: string;
  status: GoalStatus;
  createdAt: string;
  savedPaise: Paise;
  depositedPaise: Paise;
  withdrawnPaise: Paise;
  /** Balance of the savings account. */
  accountBalancePaise: Paise;
  /** What every goal kept in that account holds together. */
  accountSavedPaise: Paise;
}

export async function listGoals(workspaceId: string): Promise<GoalView[]> {
  const supabase = await createClient();
  const [goals, progress] = await Promise.all([
    supabase
      .from("savings_goals")
      .select("id, name, target_paise, target_date, account_id, status, created_at")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true }),
    supabase.rpc("savings_goal_progress", { p_workspace_id: workspaceId }),
  ]);
  if (goals.error || progress.error) throw new Error("Failed to load savings goals");
  const byId = new Map(progress.data.map((p) => [p.goal_id, p]));
  return goals.data.map((g) => {
    const p = byId.get(g.id);
    return {
      id: g.id,
      name: g.name,
      targetPaise: paiseFromDb(g.target_paise),
      targetDate: g.target_date,
      accountId: g.account_id,
      status: g.status,
      createdAt: g.created_at,
      savedPaise: paiseFromDb(p?.saved_paise ?? "0"),
      depositedPaise: paiseFromDb(p?.deposited_paise ?? "0"),
      withdrawnPaise: paiseFromDb(p?.withdrawn_paise ?? "0"),
      accountBalancePaise: paiseFromDb(p?.account_balance_paise ?? "0"),
      accountSavedPaise: paiseFromDb(p?.account_saved_paise ?? "0"),
    };
  });
}

export async function getGoal(workspaceId: string, goalId: string) {
  return (await listGoals(workspaceId)).find((g) => g.id === goalId) ?? null;
}

export interface GoalMovement {
  id: string;
  journalId: string;
  memberId: string;
  kind: "deposit" | "withdrawal";
  amountPaise: Paise;
  date: string;
  description: string | null;
  /** From a Personal account (a linked contribution), not a space account. */
  fromPersonal: boolean;
  reversed: boolean;
}

export async function listGoalMovements(
  workspaceId: string,
  goalId: string,
  limit = 100,
): Promise<GoalMovement[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("savings_contributions")
    .select(
      "id, journal_id, member_id, kind, amount_paise, created_at, journal_entries (effective_date, description, status, event_type)",
    )
    .eq("workspace_id", workspaceId)
    .eq("goal_id", goalId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error("Failed to load goal history");
  return data.map((m) => ({
    id: m.id,
    journalId: m.journal_id,
    memberId: m.member_id,
    kind: m.kind,
    amountPaise: paiseFromDb(m.amount_paise),
    date: m.journal_entries?.effective_date ?? m.created_at.slice(0, 10),
    description: m.journal_entries?.description ?? null,
    fromPersonal: m.journal_entries?.event_type === "contribution",
    reversed: m.journal_entries?.status === "reversed",
  }));
}
