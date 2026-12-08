import { ArrowLeftRight, Plus, Tags } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { TransactionFilters } from "@/components/transactions/transaction-filters";
import { TransactionList } from "@/components/transactions/transaction-list";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getRoute } from "@/config/navigation";
import { loadPersonalLedgerContext } from "@/modules/transactions/context";
import { listTransactions } from "@/modules/transactions/queries";
import {
  parseTransactionFilters,
  type TransactionFilters as Filters,
} from "@/modules/transactions/schemas";

const route = getRoute("/transactions");

export const metadata: Metadata = { title: route.label, description: route.description };

export default function TransactionsPage({ searchParams }: PageProps<"/transactions">) {
  return (
    <>
      <PageHeader
        title={route.label}
        description={route.description}
        context="personal"
        actions={
          <>
            <Link
              href="/transactions/categories"
              className={buttonVariants({ variant: "outline", size: "lg" })}
            >
              <Tags aria-hidden />
              Categories
            </Link>
            <Link href="/transactions/new" className={buttonVariants({ size: "lg" })}>
              <Plus aria-hidden />
              Add transaction
            </Link>
          </>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <TransactionsContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

function pageHref(filters: Filters, page: number) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v !== undefined && k !== "page") params.set(k, String(v));
  }
  if (page > 1) params.set("page", String(page));
  const qs = params.toString();
  return `/transactions${qs ? `?${qs}` : ""}`;
}

async function TransactionsContent({
  searchParams,
}: {
  searchParams: PageProps<"/transactions">["searchParams"];
}) {
  const filters = parseTransactionFilters(await searchParams);
  const ctx = await loadPersonalLedgerContext();
  const { rows, total, page, pageCount } = await listTransactions(
    ctx.workspaceId,
    filters,
  );
  const filtered = Object.entries(filters).some(
    ([k, v]) => k !== "page" && v !== undefined,
  );

  return (
    <div className="flex flex-col gap-4">
      <TransactionFilters
        filters={filters}
        accounts={ctx.accounts.map((a) => ({ id: a.id, name: a.name, type: a.type }))}
        categories={ctx.activeCategories}
      />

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
        />
      ) : !filtered ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-12 text-center">
          <span className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <ArrowLeftRight className="size-5" aria-hidden />
          </span>
          <p className="max-w-sm text-sm text-muted-foreground">
            Record income, expenses and transfers to see your cash flow.
          </p>
          <Link href="/transactions/new" className={buttonVariants()}>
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
              href={pageHref(filters, page - 1)}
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
              href={pageHref(filters, page + 1)}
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
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-4" role="status" aria-label="Loading transactions">
      <Skeleton className="h-36" />
      <Skeleton className="h-80" />
    </div>
  );
}
