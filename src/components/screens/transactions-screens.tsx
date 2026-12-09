import { ArrowLeftRight, CircleAlert, FileUp, Plus, Tags } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ConfirmActionButton } from "@/components/accounts/confirm-action-button";
import { CategoryForm } from "@/components/transactions/category-form";
import { TransactionFilters } from "@/components/transactions/transaction-filters";
import { TransactionForm } from "@/components/transactions/transaction-form";
import { TransactionList } from "@/components/transactions/transaction-list";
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
import { getRoute } from "@/config/navigation";
import { archiveCategoryAction } from "@/modules/transactions/actions";
import { loadLedgerContext } from "@/modules/transactions/context";
import { type CategoryView, listTransactions } from "@/modules/transactions/queries";
import {
  isEntryType,
  parseTransactionFilters,
  type TransactionFilters as Filters,
} from "@/modules/transactions/schemas";
import {
  canManageSetup,
  canRecord,
  scopePath,
  type WorkspaceScope,
} from "@/modules/workspaces/scope";

import { ExportTransactionsForm } from "./import-screens";
import { ScopedHeader } from "./scoped";

const transactionsRoute = getRoute("/transactions");

type SearchParams = Record<string, string | string[] | undefined>;

function pageHref(base: string, filters: Filters, page: number) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v !== undefined && k !== "page") params.set(k, String(v));
  }
  if (page > 1) params.set("page", String(page));
  const qs = params.toString();
  return `${base}/transactions${qs ? `?${qs}` : ""}`;
}

export async function TransactionsScreen({
  scope,
  searchParams,
}: {
  scope: WorkspaceScope;
  searchParams: SearchParams;
}) {
  const filters = parseTransactionFilters(searchParams);
  const ctx = await loadLedgerContext(scope);
  const { rows, total, page, pageCount } = await listTransactions(scope.id, filters);
  const filtered = Object.entries(filters).some(
    ([k, v]) => k !== "page" && v !== undefined,
  );
  const shared = scope.type !== "personal";
  const record = canRecord(scope);
  const exportProblem =
    searchParams.export === "too_many"
      ? "That range has more than 10,000 transactions. Choose a shorter range to export."
      : searchParams.export === "bad_range"
        ? "Choose a start date on or before the end date to export."
        : searchParams.export === "failed"
          ? "The export didn't work. Please try again."
          : null;

  return (
    <>
      <ScopedHeader
        scope={scope}
        title={transactionsRoute.label}
        description={transactionsRoute.description}
        actions={
          <>
            <Link
              href={scopePath(scope, "/transactions/categories")}
              className={buttonVariants({ variant: "outline", size: "lg" })}
            >
              <Tags aria-hidden />
              Categories
            </Link>
            {canManageSetup(scope) ? (
              <Link
                href={scopePath(scope, "/imports/new")}
                className={buttonVariants({ variant: "outline", size: "lg" })}
              >
                <FileUp aria-hidden />
                Import CSV
              </Link>
            ) : null}
            {shared ? (
              <Link
                href={scopePath(scope, "/contributions/new")}
                className={buttonVariants({ variant: "outline", size: "lg" })}
              >
                Add contribution
              </Link>
            ) : null}
            {shared ? (
              <Link
                href={scopePath(scope, "/splits/new")}
                className={buttonVariants({ variant: "outline", size: "lg" })}
              >
                Split an expense
              </Link>
            ) : null}
            <Link
              href={scopePath(scope, "/transactions/new")}
              className={buttonVariants({ size: "lg" })}
            >
              <Plus aria-hidden />
              Add transaction
            </Link>
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {exportProblem ? (
          <Alert variant="destructive" role="alert">
            <CircleAlert aria-hidden />
            <AlertDescription>{exportProblem}</AlertDescription>
          </Alert>
        ) : null}
        <TransactionFilters
          filters={filters}
          accounts={ctx.accounts.map((a) => ({ id: a.id, name: a.name, type: a.type }))}
          categories={ctx.activeCategories}
          base={scope.base}
        />

        <details className="rounded-lg border px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium">Export to CSV</summary>
          <div className="mt-3 flex flex-col gap-2">
            <ExportTransactionsForm scope={scope} today={ctx.today} />
            <p className="text-xs text-muted-foreground">
              One line per transaction, up to 10,000 per file.
              {shared
                ? " Only this space's transactions; nobody's Personal records are included."
                : ""}
            </p>
          </div>
        </details>

        <p className="text-sm text-muted-foreground" role="status">
          {total === 0
            ? filtered
              ? "No transactions match these filters."
              : "No transactions yet."
            : `${total} transaction${total === 1 ? "" : "s"}${filtered ? " match" : ""}`}
        </p>

        {rows.length > 0 ? (
          <TransactionList
            rows={rows}
            accountNames={ctx.accountNames}
            categoryNames={ctx.categoryNames}
            base={scope.base}
          />
        ) : !filtered && record ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-12 text-center">
            <span className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <ArrowLeftRight className="size-5" aria-hidden />
            </span>
            <p className="max-w-sm text-sm text-muted-foreground">
              {shared
                ? "Record contributions into the shared accounts and the expenses paid from them."
                : "Record income, expenses and transfers to see your cash flow."}
            </p>
            <Link
              href={scopePath(scope, "/transactions/new")}
              className={buttonVariants()}
            >
              Add your first transaction
            </Link>
          </div>
        ) : null}

        {pageCount > 1 ? (
          <nav
            aria-label="Pagination"
            className="flex items-center justify-between gap-2 text-sm"
          >
            {page > 1 ? (
              <Link
                href={pageHref(scope.base, filters, page - 1)}
                className={buttonVariants({ variant: "outline" })}
              >
                Previous
              </Link>
            ) : (
              <span />
            )}
            <span className="text-muted-foreground">
              Page {page} of {pageCount}
            </span>
            {page < pageCount ? (
              <Link
                href={pageHref(scope.base, filters, page + 1)}
                className={buttonVariants({ variant: "outline" })}
              >
                Next
              </Link>
            ) : (
              <span />
            )}
          </nav>
        ) : null}
      </div>
    </>
  );
}

export async function NewTransactionScreen({
  scope,
  requestedType,
}: {
  scope: WorkspaceScope;
  requestedType: unknown;
}) {
  if (!canRecord(scope)) notFound();
  const ctx = await loadLedgerContext(scope);
  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Add transaction"
        description="Every entry is recorded as a balanced ledger entry. Corrections are made by reversal, never by editing."
      />
      {scope.type !== "personal" ? (
        <p className="mb-4 text-sm text-muted-foreground">
          Paid for it yourself rather than from a shared account?{" "}
          <Link
            href={scopePath(scope, "/splits/new")}
            className="font-medium text-foreground underline underline-offset-4"
          >
            Split an expense
          </Link>{" "}
          instead.
        </p>
      ) : null}
      <Card>
        <CardContent>
          <TransactionForm
            accounts={ctx.activeAccounts}
            instruments={ctx.instruments}
            categories={ctx.activeCategories}
            today={ctx.today}
            defaultType={isEntryType(requestedType) ? requestedType : "expense"}
          />
        </CardContent>
      </Card>
    </>
  );
}

export async function CategoriesScreen({ scope }: { scope: WorkspaceScope }) {
  const ctx = await loadLedgerContext(scope);
  const manage = canManageSetup(scope);
  const active = ctx.categories.filter((c) => c.status === "active");

  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Categories"
        description="Built-in categories are shared and can't be changed. Add your own for anything they don't cover."
      />
      <div className="flex flex-col gap-6">
        {manage ? (
          <Card>
            <CardHeader>
              <CardTitle>Add a category</CardTitle>
              <CardDescription>
                Optionally place it inside an existing category.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <CategoryForm
                parents={active.map((c) => ({
                  id: c.id,
                  name: c.name,
                  kind: c.kind,
                  parentId: c.parentId,
                }))}
              />
            </CardContent>
          </Card>
        ) : null}
        <div className="grid gap-6 md:grid-cols-2">
          <CategoryGroup
            title="Expense categories"
            categories={active.filter((c) => c.kind === "expense")}
            canManage={manage}
          />
          <CategoryGroup
            title="Income categories"
            categories={active.filter((c) => c.kind === "income")}
            canManage={manage}
          />
        </div>
      </div>
    </>
  );
}

function CategoryGroup({
  title,
  categories,
  canManage,
}: {
  title: string;
  categories: CategoryView[];
  canManage: boolean;
}) {
  const top = categories.filter((c) => c.parentId === null);
  const headingId = `cat-${title.split(" ")[0]!.toLowerCase()}`;
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-2 font-heading text-base font-semibold">
        {title}
      </h2>
      <ul className="divide-y rounded-xl border bg-card">
        {top.map((parent) => (
          <li key={parent.id} className="px-4 py-2.5">
            <CategoryRow category={parent} canManage={canManage} />
            {categories
              .filter((c) => c.parentId === parent.id)
              .map((child) => (
                <div key={child.id} className="mt-1.5 pl-4">
                  <CategoryRow category={child} canManage={canManage} />
                </div>
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

function CategoryRow({
  category,
  canManage,
}: {
  category: CategoryView;
  canManage: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm">{category.name}</span>
      {category.isSystem ? (
        <Badge variant="outline" className="text-muted-foreground">
          Built-in
        </Badge>
      ) : canManage ? (
        <ConfirmActionButton
          action={archiveCategoryAction}
          id={category.id}
          label="Archive"
          confirmLabel="Archive"
          description="Past entries keep it."
          itemName={category.name}
        />
      ) : null}
    </div>
  );
}
