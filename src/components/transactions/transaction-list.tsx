import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { EVENT_LABELS } from "@/modules/transactions/model";
import type { TransactionRow } from "@/modules/transactions/queries";

import { AmountText } from "./amount-text";

function formatDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function TransactionList({
  rows,
  accountNames,
  categoryNames,
  base = "",
}: {
  rows: TransactionRow[];
  accountNames: Map<string, string>;
  categoryNames: Map<string, string>;
  /** URL prefix of the workspace's screens ("" for Personal). */
  base?: string;
}) {
  return (
    <ul className="divide-y rounded-xl border bg-card" aria-label="Transactions">
      {rows.map((tx) => {
        const accounts = tx.accountIds
          .map((id) => accountNames.get(id) ?? "Account")
          .join(" → ");
        const category = tx.categoryId ? categoryNames.get(tx.categoryId) : null;
        return (
          <li key={tx.id}>
            <Link
              href={`${base}/transactions/${tx.id}`}
              className="flex items-center justify-between gap-4 px-4 py-3 outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">
                  {tx.description ?? EVENT_LABELS[tx.eventType]}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {formatDate(tx.effectiveDate)} · {EVENT_LABELS[tx.eventType]}
                  {category ? ` · ${category}` : ""}
                  {accounts ? ` · ${accounts}` : ""}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <AmountText
                  paise={tx.amountPaise}
                  eventType={tx.eventType}
                  reversed={tx.status === "reversed"}
                  className="text-sm"
                />
                {tx.status === "reversed" ? (
                  <Badge variant="outline">Reversed</Badge>
                ) : null}
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export { formatDate };
