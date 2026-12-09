import { CircleCheck, Plus, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ProgressBar } from "@/components/budgets/progress-bar";
import {
  DepositForm,
  GoalForm,
  GoalStatusForm,
  WithdrawForm,
} from "@/components/savings/goal-forms";
import { formatDate } from "@/components/transactions/transaction-list";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  formatUtilization,
  goalBasisPoints,
  monthlyAmountNeeded,
} from "@/lib/money/budgets";
import { formatPaise, paiseToRupeeString } from "@/lib/money/paise";
import { listAccounts } from "@/modules/accounts/queries";
import { requireUser } from "@/modules/auth/session";
import {
  getGoal,
  type GoalView,
  listGoalMovements,
  listGoals,
} from "@/modules/savings/queries";
import { loadLedgerContext } from "@/modules/transactions/context";
import { getMemberDirectory } from "@/modules/workspaces/members";
import { getPersonalWorkspace } from "@/modules/workspaces/queries";
import {
  canManageSetup,
  canRecord,
  scopePath,
  type WorkspaceScope,
} from "@/modules/workspaces/scope";

import { ScopedHeader } from "./scoped";

type SearchParams = Record<string, string | string[] | undefined>;

const MONEY = ["bank", "cash", "other_asset"];

const STATUS_LABELS = { active: "Active", completed: "Completed", archived: "Archived" };

/** "₹12,000.00 of ₹50,000.00 saved · 24%", in words. */
export function goalText(goal: GoalView): string {
  return `${formatPaise(goal.savedPaise)} of ${formatPaise(goal.targetPaise)} saved · ${formatUtilization(
    goalBasisPoints(goal.targetPaise, goal.savedPaise),
  )}`;
}

/** Pace towards the target date, in words. */
export function paceText(goal: GoalView, today: string): string | null {
  if (goal.status !== "active") return null;
  if (goal.savedPaise >= goal.targetPaise)
    return "Target reached. You can mark it completed.";
  if (!goal.targetDate) return null;
  const monthly = monthlyAmountNeeded(
    goal.targetPaise,
    goal.savedPaise,
    today,
    goal.targetDate,
  );
  if (monthly === null)
    return `The target date (${formatDate(goal.targetDate)}) has passed.`;
  return `Set aside ${formatPaise(monthly)} a month to reach it by ${formatDate(goal.targetDate)}.`;
}

/** Goals sharing an account hold more than the account does. */
function shortfall(goal: GoalView) {
  return goal.accountSavedPaise > goal.accountBalancePaise && goal.status !== "archived";
}

export async function SavingsScreen({
  scope,
  flags,
}: {
  scope: WorkspaceScope;
  flags: SearchParams;
}) {
  const ctx = await loadLedgerContext(scope);
  const goals = await listGoals(scope.id);
  const manage = canManageSetup(scope);
  const showArchived = flags.archived === "show";
  const visible = goals.filter((g) => showArchived || g.status !== "archived");
  const archivedCount =
    goals.length - goals.filter((g) => g.status !== "archived").length;
  const short = [...new Set(goals.filter(shortfall).map((g) => g.accountId))].map(
    (id) => ctx.accountNames.get(id) ?? "An account",
  );

  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Savings goals"
        description="Money set aside for something specific. Deposits are transfers between accounts, so saving is never counted as spending."
        actions={
          manage ? (
            <Link
              href={scopePath(scope, "/savings/new")}
              className={buttonVariants({ size: "lg" })}
            >
              <Plus aria-hidden />
              New goal
            </Link>
          ) : null
        }
      />
      <div className="flex flex-col gap-6">
        {short.length > 0 ? (
          <Alert>
            <TriangleAlert aria-hidden />
            <AlertDescription>
              {short.join(", ")} {short.length === 1 ? "holds" : "hold"} less than the
              goals kept in {short.length === 1 ? "it" : "them"}, probably because money
              was spent from {short.length === 1 ? "it" : "them"} directly. The goals
              still show what was set aside.
            </AlertDescription>
          </Alert>
        ) : null}

        {visible.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No savings goals yet.{" "}
            {manage
              ? "Create one, choose the account the money is kept in, then add to it."
              : "Owners and admins can create them."}
          </p>
        ) : (
          <ul className="grid gap-4 lg:grid-cols-2" aria-label="Savings goals">
            {visible.map((g) => {
              const pace = paceText(g, ctx.today);
              return (
                <li key={g.id}>
                  <Card className="h-full">
                    <CardHeader>
                      <CardTitle>
                        <Link
                          href={scopePath(scope, `/savings/${g.id}`)}
                          className="underline-offset-4 hover:underline"
                        >
                          {g.name}
                        </Link>
                      </CardTitle>
                      <CardDescription>
                        Kept in {ctx.accountNames.get(g.accountId) ?? "an account"}
                        {g.targetDate ? ` · by ${formatDate(g.targetDate)}` : ""}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                        <span>{goalText(g)}</span>
                        {g.status !== "active" ? (
                          <Badge variant="outline">{STATUS_LABELS[g.status]}</Badge>
                        ) : null}
                      </div>
                      <ProgressBar
                        basisPoints={goalBasisPoints(g.targetPaise, g.savedPaise)}
                        tone="goal"
                      />
                      {pace ? (
                        <p className="text-xs text-muted-foreground">{pace}</p>
                      ) : null}
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}

        {archivedCount > 0 ? (
          <Link
            href={`${scopePath(scope, "/savings")}${showArchived ? "" : "?archived=show"}`}
            className="text-sm text-muted-foreground underline underline-offset-4"
          >
            {showArchived
              ? "Hide archived goals"
              : `Show archived goals (${archivedCount})`}
          </Link>
        ) : null}
      </div>
    </>
  );
}

function moneyAccounts(
  accounts: { id: string; name: string; type: string; status: string }[],
) {
  return accounts
    .filter((a) => a.status === "active" && MONEY.includes(a.type))
    .map((a) => ({ id: a.id, name: a.name }));
}

export async function NewGoalScreen({ scope }: { scope: WorkspaceScope }) {
  if (!canManageSetup(scope)) notFound();
  const ctx = await loadLedgerContext(scope);
  const accounts = moneyAccounts(ctx.accounts);
  return (
    <>
      <ScopedHeader
        scope={scope}
        title="New savings goal"
        description="Choose a target and the account the savings are kept in."
      />
      <Card>
        <CardContent>
          {accounts.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Add a bank or cash account first: savings are kept in one.{" "}
              <Link
                href={scopePath(scope, "/accounts/new")}
                className="font-medium text-foreground underline underline-offset-4"
              >
                Add an account
              </Link>
            </p>
          ) : (
            <GoalForm accounts={accounts} />
          )}
        </CardContent>
      </Card>
    </>
  );
}

const NOTICES: Record<string, string> = {
  created: "Goal created. Add money to it below.",
  saved: "Goal saved.",
  deposited: "Added to the goal.",
  withdrawn: "Withdrawn from the goal.",
  completed: "Goal marked as completed.",
  archived: "Goal archived.",
};

export async function GoalScreen({
  scope,
  goalId,
  flags,
}: {
  scope: WorkspaceScope;
  goalId: string;
  flags: SearchParams;
}) {
  const goal = /^[0-9a-f-]{36}$/i.test(goalId) ? await getGoal(scope.id, goalId) : null;
  if (!goal) notFound();
  const shared = scope.type !== "personal";
  const [ctx, movements, user, members, personal] = await Promise.all([
    loadLedgerContext(scope),
    listGoalMovements(scope.id, goal.id),
    requireUser(),
    shared ? getMemberDirectory(scope.id) : Promise.resolve([]),
    shared ? getPersonalWorkspace() : Promise.resolve(null),
  ]);
  const personalAccounts = personal
    ? moneyAccounts(await listAccounts(personal.id))
    : undefined;
  const others = moneyAccounts(ctx.accounts).filter((a) => a.id !== goal.accountId);
  const recordable = canRecord(scope);
  const manage = canManageSetup(scope);
  const notice = Object.keys(NOTICES).find((k) => flags[k] === "1");
  const pace = paceText(goal, ctx.today);
  const who = (id: string) => {
    if (id === user.id) return "You";
    const m = members.find((x) => x.userId === id);
    return m ? m.displayName : "Former member";
  };

  return (
    <>
      <ScopedHeader
        scope={scope}
        title={goal.name}
        description={`Kept in ${ctx.accountNames.get(goal.accountId) ?? "an account"}. Deposits and withdrawals are transfers, never income or spending.`}
      />
      <div className="flex flex-col gap-6">
        {notice ? (
          <Alert role="status">
            <CircleCheck aria-hidden />
            <AlertDescription>{NOTICES[notice]}</AlertDescription>
          </Alert>
        ) : null}

        <Card>
          <CardHeader>
            <CardDescription>
              {STATUS_LABELS[goal.status]}
              {goal.targetDate ? ` · target date ${formatDate(goal.targetDate)}` : ""}
            </CardDescription>
            <CardTitle className="text-2xl">{goalText(goal)}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <ProgressBar
              basisPoints={goalBasisPoints(goal.targetPaise, goal.savedPaise)}
              tone="goal"
            />
            {pace ? <p className="text-sm text-muted-foreground">{pace}</p> : null}
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs text-muted-foreground">Added</dt>
                <dd className="font-mono tabular-nums">
                  {formatPaise(goal.depositedPaise)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Withdrawn</dt>
                <dd className="font-mono tabular-nums">
                  {formatPaise(goal.withdrawnPaise)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Account balance</dt>
                <dd className="font-mono tabular-nums">
                  {formatPaise(goal.accountBalancePaise)}
                </dd>
              </div>
            </dl>
            {shortfall(goal) ? (
              <p className="text-sm text-muted-foreground">
                <TriangleAlert className="mr-1 inline size-4" aria-hidden />
                The account holds less than its goals (
                {formatPaise(goal.accountSavedPaise)}).
              </p>
            ) : null}
          </CardContent>
        </Card>

        {recordable ? (
          <div className="grid gap-6 lg:grid-cols-2">
            {goal.status === "active" ? (
              <Card>
                <CardHeader>
                  <CardTitle>Add money</CardTitle>
                  <CardDescription>
                    Moves money into{" "}
                    {ctx.accountNames.get(goal.accountId) ?? "the account"}.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {others.length === 0 && (personalAccounts ?? []).length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Add another bank or cash account to move money from.
                    </p>
                  ) : (
                    <DepositForm
                      goalId={goal.id}
                      spaceAccounts={others}
                      personalAccounts={personalAccounts}
                      today={ctx.today}
                    />
                  )}
                </CardContent>
              </Card>
            ) : null}
            {goal.savedPaise > 0n && others.length > 0 ? (
              <Card>
                <CardHeader>
                  <CardTitle>Withdraw</CardTitle>
                  <CardDescription>
                    Up to {formatPaise(goal.savedPaise)}, into another account
                    {shared ? " of this space" : ""}.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <WithdrawForm goalId={goal.id} accounts={others} today={ctx.today} />
                </CardContent>
              </Card>
            ) : null}
          </div>
        ) : null}

        <section aria-labelledby="goal-history" className="flex flex-col gap-2">
          <h2 id="goal-history" className="font-heading text-base font-semibold">
            History
          </h2>
          {movements.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing added yet.</p>
          ) : (
            <ul className="flex flex-col divide-y rounded-xl border">
              {movements.map((m) => (
                <li key={m.id}>
                  <Link
                    href={scopePath(scope, `/transactions/${m.journalId}`)}
                    className="flex flex-wrap items-baseline justify-between gap-2 p-3 text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <span className="flex flex-col">
                      <span>
                        {m.kind === "deposit" ? "Added" : "Withdrawn"}
                        {shared ? ` by ${who(m.memberId)}` : ""}
                        {m.fromPersonal ? " from a personal account" : ""}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {formatDate(m.date)}
                        {m.description ? ` · ${m.description}` : ""}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span
                        className={`font-mono tabular-nums ${m.reversed ? "text-muted-foreground line-through" : ""}`}
                      >
                        {m.kind === "deposit" ? "+" : "−"}
                        {formatPaise(m.amountPaise)}
                      </span>
                      {m.reversed ? <Badge variant="outline">Reversed</Badge> : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            To correct an entry, open it and reverse the transaction. A deposit that has
            since been withdrawn can be reversed after the withdrawal.
          </p>
        </section>

        {manage ? (
          <section aria-labelledby="goal-manage" className="flex flex-col gap-4">
            <h2 id="goal-manage" className="font-heading text-base font-semibold">
              Manage goal
            </h2>
            {goal.status === "active" ? (
              <Card>
                <CardContent>
                  <GoalForm
                    accounts={[]}
                    existing={{
                      goalId: goal.id,
                      name: goal.name,
                      target: paiseToRupeeString(goal.targetPaise),
                      targetDate: goal.targetDate ?? "",
                    }}
                  />
                </CardContent>
              </Card>
            ) : null}
            <div className="flex flex-wrap gap-3">
              {goal.status === "active" ? (
                <GoalStatusForm
                  goalId={goal.id}
                  status="completed"
                  label="Mark completed"
                  explanation="It stops taking deposits. You can still withdraw what it holds, and its history stays."
                />
              ) : null}
              {goal.status !== "archived" ? (
                <GoalStatusForm
                  goalId={goal.id}
                  status="archived"
                  label="Archive goal"
                  explanation="It's hidden from your goals and dashboard and stops taking deposits. The money stays in the account and the history is kept."
                />
              ) : null}
            </div>
          </section>
        ) : null}
      </div>
    </>
  );
}
