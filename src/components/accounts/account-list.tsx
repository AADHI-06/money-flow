import { CreditCard, Smartphone } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { formatPaise } from "@/lib/money/paise";
import {
  archiveAccountAction,
  archiveInstrumentAction,
} from "@/modules/accounts/actions";
import {
  ACCOUNT_TYPE_LABELS,
  type AccountType,
  isLiability,
} from "@/modules/accounts/model";
import type { AccountView, InstrumentView } from "@/modules/accounts/queries";

import { ConfirmActionButton } from "./confirm-action-button";

const GROUPS: { id: string; title: string; description: string; types: AccountType[] }[] =
  [
    {
      id: "accounts-money",
      title: "Money",
      description: "Counts towards your available balance.",
      types: ["bank", "cash"],
    },
    {
      id: "accounts-credit",
      title: "Credit and loans",
      description: "Amounts you owe. Reduce net worth.",
      types: ["credit_card", "loan", "other_liability"],
    },
    {
      id: "accounts-investments",
      title: "Investments and other assets",
      description: "Count towards net worth, not available balance.",
      types: ["investment", "other_asset"],
    },
  ];

const INSTRUMENT_LABELS: Record<InstrumentView["type"], string> = {
  upi: "UPI",
  debit_card: "Debit card",
  other: "Payment method",
};

export function AccountList({
  accounts,
  instruments,
  base = "",
  canManage = true,
}: {
  accounts: AccountView[];
  instruments: InstrumentView[];
  /** URL prefix of the workspace's screens ("" for Personal). */
  base?: string;
  /** Owners and admins manage accounts; others only see them. */
  canManage?: boolean;
}) {
  const active = accounts.filter((a) => a.status === "active");
  const archived = accounts.filter((a) => a.status === "archived");

  return (
    <div className="flex flex-col gap-8">
      {GROUPS.map((group) => {
        const items = active.filter((a) => group.types.includes(a.type));
        if (items.length === 0) return null;
        return (
          <section key={group.id} aria-labelledby={group.id}>
            <div className="mb-3 flex flex-col gap-0.5">
              <h2 id={group.id} className="font-heading text-base font-semibold">
                {group.title}
              </h2>
              <p className="text-xs text-muted-foreground">{group.description}</p>
            </div>
            <ul className="divide-y rounded-xl border bg-card">
              {items.map((account) => (
                <AccountRow
                  key={account.id}
                  account={account}
                  instruments={instruments.filter(
                    (i) => i.linkedAccountId === account.id,
                  )}
                  base={base}
                  canManage={canManage}
                />
              ))}
            </ul>
          </section>
        );
      })}

      {archived.length > 0 ? (
        <details className="group rounded-xl border bg-card">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            Archived accounts ({archived.length})
          </summary>
          <ul className="divide-y border-t">
            {archived.map((account) => (
              <li
                key={account.id}
                className="flex items-center justify-between gap-4 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{account.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {ACCOUNT_TYPE_LABELS[account.type]} · Archived
                  </p>
                </div>
                <BalanceText account={account} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function BalanceText({ account }: { account: AccountView }) {
  const owed = isLiability(account.type);
  return (
    <div className="text-right">
      <p className="font-mono text-sm font-medium tabular-nums">
        {formatPaise(account.balancePaise)}
      </p>
      <p className="text-xs text-muted-foreground">{owed ? "Owed" : "Balance"}</p>
    </div>
  );
}

function AccountRow({
  account,
  instruments,
  base,
  canManage,
}: {
  account: AccountView;
  instruments: InstrumentView[];
  base: string;
  canManage: boolean;
}) {
  const availableCredit =
    account.type === "credit_card" && account.creditLimitPaise !== null
      ? account.creditLimitPaise - account.balancePaise
      : null;

  return (
    <li className="flex flex-col gap-3 px-4 py-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{account.name}</p>
          <p className="text-xs text-muted-foreground">
            {ACCOUNT_TYPE_LABELS[account.type]}
            {account.institutionLabel ? ` · ${account.institutionLabel}` : ""}
          </p>
          {availableCredit !== null ? (
            <p className="text-xs text-muted-foreground">
              Credit limit {formatPaise(account.creditLimitPaise!)} · Available credit{" "}
              {formatPaise(availableCredit)} (not counted as money)
            </p>
          ) : null}
        </div>
        <BalanceText account={account} />
      </div>

      {account.type === "bank" ? (
        <div className="flex flex-wrap items-center gap-2">
          {instruments.map((instrument) => (
            <div key={instrument.id} className="flex items-center gap-1">
              <Badge variant="secondary">
                {instrument.type === "upi" ? (
                  <Smartphone aria-hidden />
                ) : (
                  <CreditCard aria-hidden />
                )}
                {INSTRUMENT_LABELS[instrument.type]}: {instrument.label}
                {instrument.last4 ? ` ••${instrument.last4}` : ""}
              </Badge>
              {canManage ? (
                <ConfirmActionButton
                  action={archiveInstrumentAction}
                  id={instrument.id}
                  label="Remove"
                  confirmLabel="Remove"
                  description="Past payments keep their history."
                  itemName={instrument.label}
                />
              ) : null}
            </div>
          ))}
          {canManage ? (
            <Link
              href={`${base}/accounts/payment-methods/new?account=${account.id}`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Link UPI or debit card
            </Link>
          ) : null}
        </div>
      ) : null}

      {canManage ? (
        <div className="flex justify-end">
          <ConfirmActionButton
            action={archiveAccountAction}
            id={account.id}
            label="Archive"
            confirmLabel="Archive account"
            description="No new entries. History and balance are kept."
            itemName={account.name}
          />
        </div>
      ) : null}
    </li>
  );
}
