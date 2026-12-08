import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";

import { AmountText } from "@/components/transactions/amount-text";
import { RefundForm } from "@/components/transactions/refund-form";
import { ReverseForm } from "@/components/transactions/reverse-form";
import { formatDate, TransactionList } from "@/components/transactions/transaction-list";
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
import { formatPaise } from "@/lib/money/paise";
import { formatPercent, SPLIT_METHOD_LABELS } from "@/lib/money/splits";
import { getSplitForJournal, type SplitView } from "@/modules/splits/queries";
import { requireUser } from "@/modules/auth/session";
import { loadLedgerContext } from "@/modules/transactions/context";
import { canRefund, canReverse, EVENT_LABELS } from "@/modules/transactions/model";
import { getTransaction, type TransactionLine } from "@/modules/transactions/queries";
import { getMemberDirectory } from "@/modules/workspaces/members";
import { canRecord, scopePath, type WorkspaceScope } from "@/modules/workspaces/scope";

import { ScopedHeader } from "./scoped";

const NOMINAL_LABELS: Record<string, string> = {
  income: "Income",
  expense: "Expense",
  opening_balance_equity: "Opening balance equity",
  adjustment: "Adjustment",
  investment_gain: "Realized gain",
  investment_loss: "Realized loss",
  member_contribution: "Contribution",
  contribution_to_shared: "Contribution to a shared space",
  member_paid: "Paid by",
  shared_balance: "Shared space balance",
};

type SearchParams = Record<string, string | string[] | undefined>;

export async function TransactionDetailScreen({
  scope,
  id,
  flags,
}: {
  scope: WorkspaceScope;
  id: string;
  flags: SearchParams;
}) {
  if (!z.uuid().safeParse(id).success) notFound();
  const notice =
    flags.saved === "1"
      ? "Transaction saved."
      : flags.refunded === "1"
        ? "Refund recorded."
        : flags.reversed === "1"
          ? "Transaction reversed. A reversal entry was recorded."
          : null;

  const shared = scope.type !== "personal";
  const [ctx, tx, user, members, split] = await Promise.all([
    loadLedgerContext(scope),
    getTransaction(scope.id, id),
    requireUser(),
    shared ? getMemberDirectory(scope.id) : Promise.resolve([]),
    shared ? getSplitForJournal(scope.id, id) : Promise.resolve(null),
  ]);
  if (!tx) notFound();

  const memberNames = new Map(members.map((m) => [m.userId, m.displayName]));
  const isContribution = tx.eventType === "contribution";
  const contributorId = tx.lines.find((l) => l.memberId)?.memberId ?? null;
  const active = canRecord(scope) && tx.status === "posted";
  const activeRefunds = tx.refunds.some((r) => r.status === "posted");
  // Split expenses are corrected by reversing them (ADR 0006 Q4).
  const refundable =
    !split &&
    canRecord(scope) &&
    canRefund(tx.eventType, tx.status) &&
    tx.refundablePaise > 0n;
  const reversible =
    !split && canRecord(scope) && canReverse(tx.eventType, tx.status, activeRefunds);
  // The payer, the recorder, owners and admins; the database decides
  // (only the payer when it was paid from their personal account).
  const splitReversible =
    split !== null &&
    split.status === "active" &&
    active &&
    (split.payerId === user.id || split.createdBy === user.id || scope.role !== "member");
  // Members reverse their own contributions; owners and admins any that did
  // not come from a personal account (the database decides; ADR 0005 Q2).
  const contributionReversible =
    shared &&
    isContribution &&
    active &&
    tx.reversalOf === null &&
    (contributorId === user.id || scope.role !== "member");

  function lineLabel(l: TransactionLine): string {
    if (l.accountId) return ctx.accountNames.get(l.accountId) ?? "Account";
    const label = NOMINAL_LABELS[l.nominal ?? ""] ?? l.nominal ?? "";
    if (l.memberId) return `${label} · ${memberNames.get(l.memberId) ?? "Former member"}`;
    if (l.categoryId) return `${label} · ${ctx.categoryNames.get(l.categoryId) ?? ""}`;
    return label;
  }

  return (
    <>
      <ScopedHeader
        scope={scope}
        title={tx.description ?? EVENT_LABELS[tx.eventType]}
        description={`${EVENT_LABELS[tx.eventType]} · ${formatDate(tx.effectiveDate)}`}
        actions={
          <Link
            href={scopePath(scope, "/transactions")}
            className={buttonVariants({ variant: "outline" })}
          >
            All transactions
          </Link>
        }
      />
      <div className="flex flex-col gap-6">
        {notice ? (
          <Alert role="status">
            <CircleCheck aria-hidden />
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        ) : null}

        <Card>
          <CardHeader>
            <CardDescription>Amount</CardDescription>
            <CardTitle className="flex flex-wrap items-center gap-3 text-2xl">
              <AmountText
                paise={tx.amountPaise}
                eventType={tx.eventType}
                reversed={tx.status === "reversed"}
              />
              {tx.status === "reversed" ? (
                <Badge variant="outline">Reversed</Badge>
              ) : null}
            </CardTitle>
            {tx.reason ? (
              <p className="text-sm text-muted-foreground">Reason: {tx.reason}</p>
            ) : null}
            {tx.reversalOf ? (
              <p className="text-sm">
                Reverses{" "}
                <Link
                  href={scopePath(scope, `/transactions/${tx.reversalOf}`)}
                  className="underline underline-offset-4"
                >
                  the original entry
                </Link>
                .
              </p>
            ) : null}
            {tx.reversedBy ? (
              <p className="text-sm">
                Reversed by{" "}
                <Link
                  href={scopePath(scope, `/transactions/${tx.reversedBy}`)}
                  className="underline underline-offset-4"
                >
                  this reversal entry
                </Link>
                .
              </p>
            ) : null}
            {tx.refundOf ? (
              <p className="text-sm">
                Refund of{" "}
                <Link
                  href={scopePath(scope, `/transactions/${tx.refundOf}`)}
                  className="underline underline-offset-4"
                >
                  the original expense
                </Link>
                .
              </p>
            ) : null}
            {tx.eventType === "expense_for_shared" ? (
              <p className="text-sm text-muted-foreground">
                Money you paid for a shared expense. It isn&apos;t counted as your
                personal spending; your share is shown in that space. To correct it,
                reverse the expense in the space; this side is reversed with it.
              </p>
            ) : null}
            {tx.eventType === "settlement" ? (
              <p className="text-sm text-muted-foreground">
                Your side of a settlement in a shared space. Not income or expense.
              </p>
            ) : null}
            {isContribution && !shared ? (
              <p className="text-sm text-muted-foreground">
                Money you moved into a shared space. It is not an expense. To correct it,
                reverse the contribution in that space; this side is reversed with it.
              </p>
            ) : null}
          </CardHeader>
          <CardContent>
            <h2 className="mb-2 text-sm font-medium">Ledger entries</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">
                  Double-entry lines for this transaction
                </caption>
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th scope="col" className="py-2 pr-4 font-medium">
                      Account or category
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      Debit
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      Credit
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {tx.lines.map((l) => (
                    <tr key={l.lineNo} className="border-b last:border-0">
                      <td className="py-2 pr-4">{lineLabel(l)}</td>
                      <td className="py-2 pr-4 text-right font-mono tabular-nums">
                        {l.side === "debit" ? formatPaise(l.amountPaise) : ""}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums">
                        {l.side === "credit" ? formatPaise(l.amountPaise) : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        {split ? (
          <SplitCard
            split={split}
            memberName={(id) => memberNames.get(id) ?? "Former member"}
          />
        ) : null}

        {tx.refunds.length > 0 ? (
          <section aria-labelledby="refunds-heading" className="flex flex-col gap-2">
            <h2 id="refunds-heading" className="font-heading text-base font-semibold">
              Refunds
            </h2>
            <TransactionList
              rows={tx.refunds}
              accountNames={ctx.accountNames}
              categoryNames={ctx.categoryNames}
              base={scope.base}
            />
          </section>
        ) : null}

        {refundable ? (
          <Card>
            <CardHeader>
              <CardTitle>Record a refund</CardTitle>
              <CardDescription>
                Returns money to the original account (or reduces the card balance) and
                reduces this expense.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <RefundForm
                journalId={tx.id}
                maxLabel={formatPaise(tx.refundablePaise)}
                today={ctx.today}
              />
            </CardContent>
          </Card>
        ) : null}

        {reversible || contributionReversible || splitReversible ? (
          <Card>
            <CardHeader>
              <CardTitle>Correct a mistake</CardTitle>
              <CardDescription>
                Posted entries are never edited or deleted.
                {contributionReversible && contributorId !== user.id
                  ? " A contribution made from a member's personal account can only be reversed by that member."
                  : ""}
                {splitReversible && split?.payerId !== user.id
                  ? " If the payer paid from their personal account, only they can reverse it."
                  : ""}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ReverseForm
                journalId={tx.id}
                contribution={contributionReversible}
                split={splitReversible}
              />
            </CardContent>
          </Card>
        ) : activeRefunds && tx.status === "posted" ? (
          <p className="text-sm text-muted-foreground">
            To reverse this transaction, reverse its refunds first.
          </p>
        ) : null}
      </div>
    </>
  );
}

function SplitCard({
  split,
  memberName,
}: {
  split: SplitView;
  memberName: (id: string) => string;
}) {
  const input = (value: bigint | null) =>
    value === null
      ? null
      : split.method === "percentage"
        ? formatPercent(value)
        : split.method === "weights"
          ? `${value} ${value === 1n ? "share" : "shares"}`
          : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Split</CardTitle>
        <CardDescription>
          Paid by {memberName(split.payerId)} · {SPLIT_METHOD_LABELS[split.method]}
          {split.status === "void" ? " · Cancelled by the reversal" : ""}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <table className="w-full text-sm">
          <caption className="sr-only">Each member&apos;s share of this expense</caption>
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th scope="col" className="py-1.5 font-medium">
                Member
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                Share
              </th>
            </tr>
          </thead>
          <tbody>
            {split.shares.map((s) => (
              <tr key={s.memberId} className="border-b last:border-0">
                <th scope="row" className="py-1.5 text-left font-normal">
                  {memberName(s.memberId)}
                  {input(s.inputValue) ? (
                    <span className="text-muted-foreground">
                      {" "}
                      · {input(s.inputValue)}
                    </span>
                  ) : null}
                </th>
                <td className="py-1.5 text-right font-mono tabular-nums">
                  {formatPaise(s.sharePaise)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
