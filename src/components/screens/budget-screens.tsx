import { ChevronLeft, ChevronRight, CircleCheck, Plus } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ArchiveBudgetForm, BudgetForm } from "@/components/budgets/budget-forms";
import { ProgressBar } from "@/components/budgets/progress-bar";
import { formatDate } from "@/components/transactions/transaction-list";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { addMonths, monthLabel, monthStart } from "@/lib/dates/months";
import { BUDGET_STATE_LABELS, formatUtilization } from "@/lib/money/budgets";
import { formatPaise, paiseToRupeeString } from "@/lib/money/paise";
import {
  type BudgetProgress,
  budgetProgress,
  type BudgetView,
  getBudget,
  listBudgets,
  type ProgressLine,
} from "@/modules/budgets/queries";
import { loadLedgerContext } from "@/modules/transactions/context";
import {
  canManageSetup,
  scopePath,
  type WorkspaceScope,
} from "@/modules/workspaces/scope";

import { ScopedHeader } from "./scoped";

type SearchParams = Record<string, string | string[] | undefined>;

/** "?month=2026-11" → "2026-11-01"; anything else → this month. */
function chosenMonth(flags: SearchParams, today: string): string {
  const raw = typeof flags.month === "string" ? flags.month : "";
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? `${raw}-01` : monthStart(today);
}

function periodText(budget: BudgetView, progress: BudgetProgress | undefined): string {
  if (budget.period === "monthly")
    return progress
      ? `Every month · ${monthLabel(progress.periodStart, "long")}`
      : "Every month";
  return `${formatDate(budget.startsOn)} – ${formatDate(budget.endsOn ?? budget.startsOn)}`;
}

/** "₹4,200.00 of ₹5,000.00 used · 84% · Near limit", in words. */
export function lineText(line: ProgressLine): string {
  if (line.limitPaise === null) return `${formatPaise(line.usedPaise)} spent`;
  const parts = [
    `${formatPaise(line.usedPaise)} of ${formatPaise(line.limitPaise)} used`,
    formatUtilization(line.utilizationBp ?? 0),
  ];
  if (line.state) parts.push(BUDGET_STATE_LABELS[line.state]);
  return parts.join(" · ");
}

function remainingText(line: ProgressLine): string | null {
  if (line.remainingPaise === null) return null;
  return line.remainingPaise >= 0n
    ? `${formatPaise(line.remainingPaise)} left`
    : `${formatPaise(-line.remainingPaise)} over`;
}

export function BudgetLine({ label, line }: { label: string; line: ProgressLine }) {
  const remaining = remainingText(line);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground">
          {lineText(line)}
          {remaining ? ` · ${remaining}` : ""}
        </span>
      </div>
      {line.limitPaise !== null ? (
        <ProgressBar basisPoints={line.utilizationBp ?? 0} tone={line.state ?? "under"} />
      ) : null}
    </div>
  );
}

export async function BudgetsScreen({
  scope,
  flags,
}: {
  scope: WorkspaceScope;
  flags: SearchParams;
}) {
  const ctx = await loadLedgerContext(scope);
  const month = chosenMonth(flags, ctx.today);
  const thisMonth = monthStart(ctx.today);
  const on = month === thisMonth ? ctx.today : month;
  const [budgets, progress] = await Promise.all([
    listBudgets(scope.id),
    budgetProgress(scope.id, on),
  ]);
  const manage = canManageSetup(scope);
  const notice =
    flags.created === "1"
      ? "Budget created."
      : flags.saved === "1"
        ? "Budget saved."
        : flags.archived === "1"
          ? "Budget archived."
          : null;
  const monthHref = (m: string) =>
    `${scopePath(scope, "/budgets")}?month=${m.slice(0, 7)}`;
  const hasMonthly = budgets.some((b) => b.period === "monthly");

  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Budgets"
        description={
          scope.type === "personal"
            ? "Spending plans for your personal money. Transfers, savings, card bill payments and your share of shared spending don't count here."
            : "Spending plans for this space. Split expenses count in full; transfers, contributions and savings don't count."
        }
        actions={
          manage ? (
            <Link
              href={scopePath(scope, "/budgets/new")}
              className={buttonVariants({ size: "lg" })}
            >
              <Plus aria-hidden />
              New budget
            </Link>
          ) : null
        }
      />
      <div className="flex flex-col gap-6">
        {notice ? (
          <Alert role="status">
            <CircleCheck aria-hidden />
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        ) : null}

        {hasMonthly ? (
          <nav
            aria-label="Budget month"
            className="flex items-center justify-between gap-2 sm:justify-start"
          >
            <Link
              href={monthHref(addMonths(month, -1))}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <ChevronLeft aria-hidden />
              Previous month
            </Link>
            <p className="min-w-36 text-center text-sm font-medium" aria-live="polite">
              {monthLabel(month, "long")}
            </p>
            <Link
              href={monthHref(addMonths(month, 1))}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Next month
              <ChevronRight aria-hidden />
            </Link>
          </nav>
        ) : null}

        {budgets.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No budgets yet.{" "}
            {manage
              ? "Create one to set a monthly or one-off spending limit, overall or by category."
              : "Owners and admins can create them."}
          </p>
        ) : (
          <ul className="grid gap-4 lg:grid-cols-2" aria-label="Budgets">
            {budgets.map((b) => {
              const p = progress.get(b.id);
              const outside =
                b.period === "monthly"
                  ? month < monthStart(b.startsOn)
                  : ctx.today < b.startsOn;
              return (
                <li key={b.id}>
                  <Card className="h-full">
                    <CardHeader>
                      <CardTitle>{b.name}</CardTitle>
                      <CardDescription>{periodText(b, p)}</CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-4">
                      {outside ? (
                        <p className="text-sm text-muted-foreground">
                          {b.period === "monthly"
                            ? `Starts in ${monthLabel(b.startsOn, "long")}.`
                            : "This budget hasn't started yet."}
                        </p>
                      ) : null}
                      {p ? (
                        <>
                          <BudgetLine
                            label={
                              b.overallLimitPaise === null ? "All spending" : "Overall"
                            }
                            line={p.overall}
                          />
                          {p.categories.map((c) => (
                            <BudgetLine
                              key={c.categoryId}
                              label={ctx.categoryNames.get(c.categoryId!) ?? "Category"}
                              line={c}
                            />
                          ))}
                        </>
                      ) : null}
                      {manage ? (
                        <div>
                          <Link
                            href={scopePath(scope, `/budgets/${b.id}`)}
                            className={buttonVariants({ variant: "outline", size: "sm" })}
                            aria-label={`Edit ${b.name}`}
                          >
                            Edit
                          </Link>
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}

        <p className="text-xs text-muted-foreground">
          Spending is net of refunds. A transaction that was reversed, and its reversal,
          are left out of budgets entirely, so a month&apos;s budget can differ from the
          dashboard&apos;s category chart when a correction falls in another month.
        </p>
      </div>
    </>
  );
}

async function expenseCategories(scope: WorkspaceScope, keep: string[] = []) {
  const ctx = await loadLedgerContext(scope);
  return {
    ctx,
    categories: ctx.categories
      .filter(
        (c) => c.kind === "expense" && (c.status === "active" || keep.includes(c.id)),
      )
      .map((c) => ({ id: c.id, name: c.name, parentId: c.parentId })),
  };
}

export async function NewBudgetScreen({ scope }: { scope: WorkspaceScope }) {
  if (!canManageSetup(scope)) notFound();
  const { ctx, categories } = await expenseCategories(scope);
  return (
    <>
      <ScopedHeader
        scope={scope}
        title="New budget"
        description="A spending limit for every month, or for one range of dates. Spending is worked out from your transactions."
      />
      <Card>
        <CardContent>
          <BudgetForm
            categories={categories}
            thisMonth={ctx.today.slice(0, 7)}
            today={ctx.today}
          />
        </CardContent>
      </Card>
    </>
  );
}

export async function EditBudgetScreen({
  scope,
  budgetId,
}: {
  scope: WorkspaceScope;
  budgetId: string;
}) {
  if (!canManageSetup(scope)) notFound();
  const budget = /^[0-9a-f-]{36}$/i.test(budgetId)
    ? await getBudget(scope.id, budgetId)
    : null;
  if (!budget || budget.status !== "active") notFound();
  const { ctx, categories } = await expenseCategories(
    scope,
    budget.limits.map((l) => l.categoryId),
  );
  return (
    <>
      <ScopedHeader
        scope={scope}
        title={`Edit ${budget.name}`}
        description={
          budget.period === "monthly"
            ? "New limits apply to every month, including past months when you look back."
            : `For ${formatDate(budget.startsOn)} – ${formatDate(budget.endsOn ?? budget.startsOn)}.`
        }
      />
      <div className="flex flex-col gap-6">
        <Card>
          <CardContent>
            <BudgetForm
              categories={categories}
              thisMonth={ctx.today.slice(0, 7)}
              today={ctx.today}
              existing={{
                budgetId: budget.id,
                name: budget.name,
                overall:
                  budget.overallLimitPaise === null
                    ? ""
                    : paiseToRupeeString(budget.overallLimitPaise),
                warnAt: String(budget.warnAtPercent),
                limits: Object.fromEntries(
                  budget.limits.map((l) => [
                    l.categoryId,
                    paiseToRupeeString(l.limitPaise),
                  ]),
                ),
              }}
            />
          </CardContent>
        </Card>
        <div>
          <ArchiveBudgetForm budgetId={budget.id} name={budget.name} />
        </div>
      </div>
    </>
  );
}
