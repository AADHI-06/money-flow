import { Plus, Wallet } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AccountForm } from "@/components/accounts/account-form";
import { AccountList } from "@/components/accounts/account-list";
import { BalanceSummaryCards } from "@/components/accounts/balance-summary-cards";
import { InstrumentForm } from "@/components/accounts/instrument-form";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { getRoute } from "@/config/navigation";
import { todayInTimeZone } from "@/lib/dates/today";
import { summarizeBalances } from "@/modules/accounts/model";
import { listAccounts, listInstruments } from "@/modules/accounts/queries";
import { getMyProfile } from "@/modules/auth/profile-queries";
import {
  canManageSetup,
  scopePath,
  type WorkspaceScope,
} from "@/modules/workspaces/scope";

import { ScopedHeader } from "./scoped";

const accountsRoute = getRoute("/accounts");

export async function AccountsScreen({ scope }: { scope: WorkspaceScope }) {
  const manage = canManageSetup(scope);
  const [accounts, instruments] = await Promise.all([
    listAccounts(scope.id),
    listInstruments(scope.id),
  ]);
  const personal = scope.type === "personal";

  return (
    <>
      <ScopedHeader
        scope={scope}
        title={accountsRoute.label}
        description={
          personal
            ? accountsRoute.description
            : "Pooled accounts held for this space. Members' personal accounts never appear here."
        }
        actions={
          manage ? (
            <Link
              href={scopePath(scope, "/accounts/new")}
              className={buttonVariants({ size: "lg" })}
            >
              <Plus aria-hidden />
              Add account
            </Link>
          ) : undefined
        }
      />
      {accounts.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-12 text-center">
          <span className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Wallet className="size-5" aria-hidden />
          </span>
          <div className="flex flex-col gap-1">
            <h2 className="font-heading text-base font-semibold">No accounts yet</h2>
            <p className="max-w-sm text-sm text-muted-foreground">
              {personal
                ? "Add your bank accounts and cash first. Then add credit cards, loans and investments to see your net worth."
                : manage
                  ? "Add the shared bank account or cash kitty that members contribute to."
                  : "An owner or admin adds the shared accounts for this space."}
            </p>
          </div>
          {manage ? (
            <Link href={scopePath(scope, "/accounts/new")} className={buttonVariants()}>
              Add your first account
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          <BalanceSummaryCards summary={summarizeBalances(accounts)} showLiabilities />
          <AccountList
            accounts={accounts}
            instruments={instruments}
            base={scope.base}
            canManage={manage}
          />
        </div>
      )}
    </>
  );
}

export async function NewAccountScreen({ scope }: { scope: WorkspaceScope }) {
  if (!canManageSetup(scope)) notFound();
  const profile = await getMyProfile();
  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Add account"
        description="Accounts hold money or record what you owe. Balances come only from recorded entries."
      />
      <Card>
        <CardContent>
          <AccountForm today={todayInTimeZone(profile.timezone)} />
        </CardContent>
      </Card>
    </>
  );
}

export async function NewPaymentMethodScreen({
  scope,
  requestedAccount,
}: {
  scope: WorkspaceScope;
  requestedAccount: unknown;
}) {
  if (!canManageSetup(scope)) notFound();
  const accounts = await listAccounts(scope.id);
  const banks = accounts
    .filter((a) => a.type === "bank" && a.status === "active")
    .map((a) => ({ id: a.id, name: a.name }));
  const defaultAccountId =
    typeof requestedAccount === "string" && banks.some((b) => b.id === requestedAccount)
      ? requestedAccount
      : null;

  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Link UPI or debit card"
        description="UPI and debit cards are ways to pay from a bank account, not separate balances."
      />
      <Card>
        <CardContent>
          {banks.length === 0 ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-muted-foreground">
                Add a bank account first, then link UPI or a debit card to it.
              </p>
              <Link href={scopePath(scope, "/accounts/new")} className={buttonVariants()}>
                Add bank account
              </Link>
            </div>
          ) : (
            <InstrumentForm bankAccounts={banks} defaultAccountId={defaultAccountId} />
          )}
        </CardContent>
      </Card>
    </>
  );
}
