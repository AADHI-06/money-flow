import { Plus, Wallet } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AccountList } from "@/components/accounts/account-list";
import { BalanceSummaryCards } from "@/components/accounts/balance-summary-cards";
import { PageHeader } from "@/components/layout/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getRoute } from "@/config/navigation";
import { summarizeBalances } from "@/modules/accounts/model";
import { listAccounts, listInstruments } from "@/modules/accounts/queries";
import { requireWorkspaceMembership } from "@/modules/workspaces/authorization";
import { getPersonalWorkspace } from "@/modules/workspaces/queries";

const route = getRoute("/accounts");

export const metadata: Metadata = { title: route.label, description: route.description };

export default function AccountsPage() {
  return (
    <>
      <PageHeader
        title={route.label}
        description={route.description}
        context="personal"
        actions={
          <Link href="/accounts/new" className={buttonVariants({ size: "lg" })}>
            <Plus aria-hidden />
            Add account
          </Link>
        }
      />
      <Suspense fallback={<AccountsSkeleton />}>
        <AccountsContent />
      </Suspense>
    </>
  );
}

async function AccountsContent() {
  const personal = await getPersonalWorkspace();
  const membership = await requireWorkspaceMembership(personal.id);
  const [accounts, instruments] = await Promise.all([
    listAccounts(membership.workspaceId),
    listInstruments(membership.workspaceId),
  ]);

  if (accounts.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-12 text-center">
        <span className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <Wallet className="size-5" aria-hidden />
        </span>
        <div className="flex flex-col gap-1">
          <h2 className="font-heading text-base font-semibold">No accounts yet</h2>
          <p className="max-w-sm text-sm text-muted-foreground">
            Add your bank accounts and cash first. Then add credit cards, loans and
            investments to see your net worth.
          </p>
        </div>
        <Link href="/accounts/new" className={buttonVariants()}>
          Add your first account
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <BalanceSummaryCards summary={summarizeBalances(accounts)} showLiabilities />
      <AccountList accounts={accounts} instruments={instruments} />
    </div>
  );
}

function AccountsSkeleton() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-label="Loading accounts">
      <div className="grid gap-4 sm:grid-cols-3">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
      <Skeleton className="h-56" />
    </div>
  );
}
