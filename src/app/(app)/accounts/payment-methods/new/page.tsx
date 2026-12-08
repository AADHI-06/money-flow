import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { InstrumentForm } from "@/components/accounts/instrument-form";
import { PageHeader } from "@/components/layout/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { listAccounts } from "@/modules/accounts/queries";
import { requireWorkspaceMembership } from "@/modules/workspaces/authorization";
import { getPersonalWorkspace } from "@/modules/workspaces/queries";

export const metadata: Metadata = { title: "Link payment method" };

export default function NewPaymentMethodPage({
  searchParams,
}: PageProps<"/accounts/payment-methods/new">) {
  return (
    <>
      <PageHeader
        title="Link UPI or debit card"
        description="UPI and debit cards are ways to pay from a bank account, not separate balances."
        context="personal"
      />
      <Card>
        <CardContent>
          <Suspense fallback={<Skeleton className="h-72" />}>
            <PaymentMethodForm searchParams={searchParams} />
          </Suspense>
        </CardContent>
      </Card>
    </>
  );
}

async function PaymentMethodForm({
  searchParams,
}: {
  searchParams: PageProps<"/accounts/payment-methods/new">["searchParams"];
}) {
  const personal = await getPersonalWorkspace();
  const membership = await requireWorkspaceMembership(
    personal.id,
    "workspace.update_settings",
  );
  const accounts = await listAccounts(membership.workspaceId);
  const banks = accounts
    .filter((a) => a.type === "bank" && a.status === "active")
    .map((a) => ({ id: a.id, name: a.name }));

  if (banks.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-muted-foreground">
          Add a bank account first, then link UPI or a debit card to it.
        </p>
        <Link href="/accounts/new" className={buttonVariants()}>
          Add bank account
        </Link>
      </div>
    );
  }

  const requested = (await searchParams).account;
  const defaultAccountId =
    typeof requested === "string" && banks.some((b) => b.id === requested)
      ? requested
      : null;

  return <InstrumentForm bankAccounts={banks} defaultAccountId={defaultAccountId} />;
}
