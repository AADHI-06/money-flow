import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { TransactionForm } from "@/components/transactions/transaction-form";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { loadPersonalLedgerContext } from "@/modules/transactions/context";
import { isEntryType } from "@/modules/transactions/schemas";

export const metadata: Metadata = { title: "Add transaction" };

export default function NewTransactionPage({
  searchParams,
}: PageProps<"/transactions/new">) {
  return (
    <>
      <PageHeader
        title="Add transaction"
        description="Every entry is recorded as a balanced ledger entry. Corrections are made by reversal, never by editing."
        context="personal"
      />
      <Card>
        <CardContent>
          <Suspense fallback={<Skeleton className="h-[28rem]" />}>
            <NewTransactionForm searchParams={searchParams} />
          </Suspense>
        </CardContent>
      </Card>
    </>
  );
}

async function NewTransactionForm({
  searchParams,
}: {
  searchParams: PageProps<"/transactions/new">["searchParams"];
}) {
  const ctx = await loadPersonalLedgerContext();
  const requested = (await searchParams).type;
  return (
    <TransactionForm
      accounts={ctx.activeAccounts}
      instruments={ctx.instruments}
      categories={ctx.activeCategories}
      today={ctx.today}
      defaultType={isEntryType(requested) ? requested : "expense"}
    />
  );
}
