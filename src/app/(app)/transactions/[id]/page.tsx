import { CircleCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { PageHeader } from "@/components/layout/page-header";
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
import { Skeleton } from "@/components/ui/skeleton";
import { formatPaise } from "@/lib/money/paise";
import { loadPersonalLedgerContext } from "@/modules/transactions/context";
import { canRefund, canReverse, EVENT_LABELS } from "@/modules/transactions/model";
import { getTransaction } from "@/modules/transactions/queries";

export const metadata: Metadata = { title: "Transaction" };

const NOMINAL_LABELS: Record<string, string> = {
  income: "Income",
  expense: "Expense",
  opening_balance_equity: "Opening balance equity",
  adjustment: "Adjustment",
  investment_gain: "Realized gain",
  investment_loss: "Realized loss",
};

export default function TransactionPage({
  params,
  searchParams,
}: PageProps<"/transactions/[id]">) {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <TransactionDetail params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function TransactionDetail({
  params,
  searchParams,
}: Pick<PageProps<"/transactions/[id]">, "params" | "searchParams">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const flags = await searchParams;
  const notice =
    flags.saved === "1"
      ? "Transaction saved."
      : flags.refunded === "1"
        ? "Refund recorded."
        : flags.reversed === "1"
          ? "Transaction reversed. A reversal entry was recorded."
          : null;

  const ctx = await loadPersonalLedgerContext();
  const tx = await getTransaction(ctx.workspaceId, id);
  if (!tx) notFound();

  const activeRefunds = tx.refunds.some((r) => r.status === "posted");
  const refundable = canRefund(tx.eventType, tx.status) && tx.refundablePaise > 0n;
  const reversible = canReverse(tx.eventType, tx.status, activeRefunds);

  return (
    <>
      <PageHeader
        title={tx.description ?? EVENT_LABELS[tx.eventType]}
        description={`${EVENT_LABELS[tx.eventType]} · ${formatDate(tx.effectiveDate)}`}
        context="personal"
        actions={
          <Link href="/transactions" className={buttonVariants({ variant: "outline" })}>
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
                  href={`/transactions/${tx.reversalOf}`}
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
                  href={`/transactions/${tx.reversedBy}`}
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
                  href={`/transactions/${tx.refundOf}`}
                  className="underline underline-offset-4"
                >
                  the original expense
                </Link>
                .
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
                      <td className="py-2 pr-4">
                        {l.accountId
                          ? (ctx.accountNames.get(l.accountId) ?? "Account")
                          : `${NOMINAL_LABELS[l.nominal ?? ""] ?? l.nominal}${
                              l.categoryId
                                ? ` · ${ctx.categoryNames.get(l.categoryId) ?? ""}`
                                : ""
                            }`}
                      </td>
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

        {tx.refunds.length > 0 ? (
          <section aria-labelledby="refunds-heading" className="flex flex-col gap-2">
            <h2 id="refunds-heading" className="font-heading text-base font-semibold">
              Refunds
            </h2>
            <TransactionList
              rows={tx.refunds}
              accountNames={ctx.accountNames}
              categoryNames={ctx.categoryNames}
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

        {reversible ? (
          <Card>
            <CardHeader>
              <CardTitle>Correct a mistake</CardTitle>
              <CardDescription>
                Posted entries are never edited or deleted.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ReverseForm journalId={tx.id} />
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
