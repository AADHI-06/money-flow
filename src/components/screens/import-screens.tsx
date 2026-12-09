import { CircleAlert, CircleCheck, Download, FileUp } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  CancelImportForm,
  ImportReview,
  type ReviewRow,
  ReverseImportForm,
} from "@/components/imports/import-review";
import { ImportWizard } from "@/components/imports/import-wizard";
import { formatDate } from "@/components/transactions/transaction-list";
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
import { ACCOUNT_TYPE_LABELS } from "@/modules/accounts/model";
import {
  getImport,
  type ImportRowView,
  type ImportStatus,
  type ImportView,
  listImportRows,
  listImports,
  previousImportOf,
  purgeStaleImports,
} from "@/modules/imports/queries";
import { loadLedgerContext } from "@/modules/transactions/context";
import {
  canManageSetup,
  scopePath,
  type WorkspaceScope,
} from "@/modules/workspaces/scope";

import { ScopedHeader } from "./scoped";

type SearchParams = Record<string, string | string[] | undefined>;

const IMPORT_TYPES = new Set(["bank", "cash", "other_asset", "credit_card"]);
const FUNDING_TYPES = new Set(["bank", "cash", "other_asset"]);

const STATUS_LABELS: Record<ImportStatus, string> = {
  draft: "Waiting for review",
  committed: "Imported",
  cancelled: "Cancelled",
  reversed: "Undone",
};

const plural = (n: number, word: string) =>
  `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;

/** "12 imported · 3 skipped · 1 rejected" */
export function importCountsText(
  b: Pick<ImportView, "importedCount" | "skippedCount" | "rejectedCount">,
) {
  return `${b.importedCount} imported · ${b.skippedCount} skipped · ${b.rejectedCount} rejected`;
}

function timestampDate(ts: string) {
  return formatDate(ts.slice(0, 10));
}

export async function ImportsScreen({
  scope,
  flags,
}: {
  scope: WorkspaceScope;
  flags: SearchParams;
}) {
  const manage = canManageSetup(scope);
  if (manage) await purgeStaleImports(scope.id);
  const [imports, ctx] = await Promise.all([
    listImports(scope.id),
    loadLedgerContext(scope),
  ]);

  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Imports"
        description="Bring in transactions from a bank or card statement saved as CSV. Nothing is recorded until you review the rows and confirm."
        actions={
          manage ? (
            <Link
              href={scopePath(scope, "/imports/new")}
              className={buttonVariants({ size: "lg" })}
            >
              <FileUp aria-hidden />
              Import a statement
            </Link>
          ) : null
        }
      />
      <div className="flex flex-col gap-6">
        {flags.cancelled === "1" ? (
          <Alert role="status">
            <CircleCheck aria-hidden />
            <AlertDescription>Import cancelled. Nothing was recorded.</AlertDescription>
          </Alert>
        ) : null}
        {imports.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No imports yet.{" "}
            {manage
              ? "Download your statement as CSV from your bank's website, then import it here."
              : "Owners and admins can import statements."}
          </p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border" aria-label="Imports">
            {imports.map((b) => (
              <li
                key={b.id}
                className="flex flex-col gap-1 p-4 sm:flex-row sm:justify-between"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <Link
                    href={scopePath(scope, `/imports/${b.id}`)}
                    className="truncate font-medium underline-offset-4 hover:underline"
                  >
                    {b.fileName}
                  </Link>
                  <p className="text-sm text-muted-foreground">
                    {ctx.accountNames.get(b.accountId) ?? "Account"} ·{" "}
                    {timestampDate(b.committedAt ?? b.createdAt)} ·{" "}
                    {b.status === "draft"
                      ? plural(b.rowCount, "row")
                      : importCountsText(b)}
                  </p>
                </div>
                <Badge variant={b.status === "draft" ? "outline" : "secondary"}>
                  {STATUS_LABELS[b.status]}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          Imports waiting for review are deleted after 7 days. To export transactions, use{" "}
          <Link
            href={scopePath(scope, "/transactions")}
            className="underline underline-offset-4"
          >
            Transactions
          </Link>
          .
        </p>
      </div>
    </>
  );
}

export async function NewImportScreen({
  scope,
  flags,
}: {
  scope: WorkspaceScope;
  flags: SearchParams;
}) {
  if (!canManageSetup(scope)) notFound();
  const ctx = await loadLedgerContext(scope);
  const accounts = ctx.activeAccounts
    .filter((a) => IMPORT_TYPES.has(a.type))
    .map((a) => ({
      id: a.id,
      name: a.name,
      typeLabel: ACCOUNT_TYPE_LABELS[a.type],
      isCard: a.type === "credit_card",
    }));
  const preset = typeof flags.account === "string" ? flags.account : undefined;
  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Import a statement"
        description="Choose the account and CSV file, match the columns, then review every row before anything is recorded."
      />
      {accounts.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Add a bank, cash or credit card account first.{" "}
          <Link
            href={scopePath(scope, "/accounts")}
            className="underline underline-offset-4"
          >
            Go to accounts
          </Link>
        </p>
      ) : (
        <ImportWizard
          accounts={accounts}
          defaultAccountId={accounts.some((a) => a.id === preset) ? preset : undefined}
        />
      )}
    </>
  );
}

function toReviewRow(scope: WorkspaceScope, r: ImportRowView): ReviewRow {
  return {
    rowNo: r.rowNo,
    date: r.effectiveDate ? formatDate(r.effectiveDate) : null,
    amount: r.amountPaise === null ? null : r.amountPaise.toString(),
    description: r.description,
    status: r.status,
    errors: r.errors,
    kind: r.kind,
    include: r.include,
    categoryId: r.categoryId,
    categoryNote: r.categoryNote,
    counterAccountId: r.counterAccountId,
    duplicateHref: r.duplicateOf
      ? scopePath(scope, `/transactions/${r.duplicateOf}`)
      : null,
    duplicateOfRow: r.duplicateOfRow,
  };
}

function rowOutcome(r: ImportRowView): string {
  if (r.journalId) return "Imported";
  if (r.status === "invalid") return `Rejected: ${r.errors.join("; ")}`;
  return r.status === "duplicate" ? "Skipped (possible duplicate)" : "Skipped";
}

export async function ImportScreen({
  scope,
  importId,
  flags,
}: {
  scope: WorkspaceScope;
  importId: string;
  flags: SearchParams;
}) {
  const batch = await getImport(scope.id, importId);
  if (!batch || batch.status === "cancelled") notFound();
  const [rows, ctx, previous] = await Promise.all([
    listImportRows(importId),
    loadLedgerContext(scope),
    batch.status === "draft" ? previousImportOf(batch) : Promise.resolve(null),
  ]);
  const manage = canManageSetup(scope);
  const account = ctx.accounts.find((a) => a.id === batch.accountId);
  const isCard = account?.type === "credit_card";
  const accountName = account?.name ?? "Account";
  const others = ctx.activeAccounts.filter((a) => a.id !== batch.accountId);
  const option = (a: { id: string; name: string }) => ({ id: a.id, name: a.name });
  const categories = (kind: "income" | "expense") =>
    ctx.activeCategories.filter((c) => c.kind === kind).map(option);

  const header = (
    <ScopedHeader
      scope={scope}
      title={batch.status === "draft" ? "Review import" : "Import"}
      description={`${batch.fileName} · ${accountName} · ${plural(batch.rowCount, "row")}`}
    />
  );

  if (batch.status === "draft") {
    return (
      <>
        {header}
        <div className="flex flex-col gap-6">
          {previous ? (
            <Alert>
              <CircleAlert aria-hidden />
              <AlertDescription>
                This file looks like one you imported into {accountName} on{" "}
                {timestampDate(previous)}. Possible duplicates start as Skip.
              </AlertDescription>
            </Alert>
          ) : null}
          {manage ? (
            <>
              <ImportReview
                importId={batch.id}
                rows={rows.map((r) => toReviewRow(scope, r))}
                isCard={isCard}
                expenseCategories={categories("expense")}
                incomeCategories={categories("income")}
                outAccounts={others
                  .filter((a) => FUNDING_TYPES.has(a.type) || a.type === "credit_card")
                  .map(option)}
                inAccounts={others.filter((a) => FUNDING_TYPES.has(a.type)).map(option)}
              />
              <CancelImportForm importId={batch.id} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              An owner or admin is reviewing this import. Nothing has been recorded yet.
            </p>
          )}
        </div>
      </>
    );
  }

  const notice =
    flags.imported === "1"
      ? `Imported ${plural(batch.importedCount, "transaction")}.`
      : flags.reversed === "1"
        ? "Import undone. Its transactions were reversed; their history is kept."
        : null;

  return (
    <>
      {header}
      <div className="flex flex-col gap-6">
        {notice ? (
          <Alert role="status">
            <CircleCheck aria-hidden />
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        ) : null}
        <Card>
          <CardHeader>
            <CardTitle>{STATUS_LABELS[batch.status]}</CardTitle>
            <CardDescription>
              {importCountsText(batch)}
              {batch.committedAt ? ` · ${timestampDate(batch.committedAt)}` : ""}
              {batch.reversedAt ? ` · undone ${timestampDate(batch.reversedAt)}` : ""}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="flex flex-col divide-y text-sm" aria-label="Row results">
              {rows.map((r) => (
                <li
                  key={r.rowNo}
                  className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2"
                >
                  <span className="min-w-0">
                    <span className="text-muted-foreground">Row {r.rowNo} · </span>
                    {r.description ?? "No description"}
                    {r.amountPaise !== null ? ` · ${formatPaise(r.amountPaise)}` : ""}
                  </span>
                  {r.journalId ? (
                    <Link
                      href={scopePath(scope, `/transactions/${r.journalId}`)}
                      className="underline underline-offset-4"
                    >
                      Imported
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">{rowOutcome(r)}</span>
                  )}
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
        {manage && batch.status === "committed" ? (
          <Card>
            <CardHeader>
              <CardTitle>Undo this import</CardTitle>
              <CardDescription>
                Imported the wrong file? This reverses every transaction from it in one
                step.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ReverseImportForm importId={batch.id} count={batch.importedCount} />
            </CardContent>
          </Card>
        ) : null}
        <Link
          href={scopePath(scope, "/imports")}
          className={buttonVariants({ variant: "outline", className: "self-start" })}
        >
          Back to imports
        </Link>
      </div>
    </>
  );
}

/** Export card for the Transactions page (ADR 0008 §7). */
export function ExportTransactionsForm({
  scope,
  today,
}: {
  scope: WorkspaceScope;
  today: string;
}) {
  const yearStart = `${today.slice(0, 4)}-01-01`;
  return (
    <form
      method="get"
      action={`/api/workspaces/${scope.id}/export/transactions.csv`}
      className="flex flex-wrap items-end gap-3"
      aria-label="Export transactions"
    >
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">From</span>
        <input
          type="date"
          name="from"
          defaultValue={yearStart}
          required
          className="h-9 rounded-lg border border-input bg-transparent px-2.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">To</span>
        <input
          type="date"
          name="to"
          defaultValue={today}
          required
          className="h-9 rounded-lg border border-input bg-transparent px-2.5 text-sm"
        />
      </label>
      <button type="submit" className={buttonVariants({ variant: "outline" })}>
        <Download aria-hidden />
        Export CSV
      </button>
    </form>
  );
}
