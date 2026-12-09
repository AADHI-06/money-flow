import { CircleCheck, Info, Plus } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  AdjustForm,
  ArchiveHoldingForm,
  BuyForm,
  HoldingForm,
  IncomeForm,
  SellForm,
  ValuationForm,
} from "@/components/investments/holding-forms";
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
import { formatPaise, type Paise } from "@/lib/money/paise";
import {
  formatGainPercent,
  formatUnits,
  gainBasisPoints,
  pricePerUnit,
} from "@/lib/money/units";
import { requireUser } from "@/modules/auth/session";
import {
  type HoldingView,
  marketValue,
  portfolioTotals,
  summarizeInvestmentAccounts,
} from "@/modules/investments/model";
import {
  getHolding,
  type HoldingEntry,
  listHoldingEntries,
  listHoldings,
  listValuations,
} from "@/modules/investments/queries";
import { ASSET_CLASS_LABELS } from "@/modules/investments/schemas";
import { loadLedgerContext } from "@/modules/transactions/context";
import { getMemberDirectory } from "@/modules/workspaces/members";
import {
  canManageSetup,
  canRecord,
  scopePath,
  type WorkspaceScope,
} from "@/modules/workspaces/scope";

import { ScopedHeader } from "./scoped";

type SearchParams = Record<string, string | string[] | undefined>;

const MONEY = ["bank", "cash", "other_asset"];

const ESTIMATE_NOTE =
  "Market values are estimates from valuations you enter. Balances and net worth at cost come from your ledger.";

/** "+₹200.00 (+20.00%)" */
export function gainText(gain: Paise, cost: Paise): string {
  const bp = gainBasisPoints(gain, cost);
  return `${formatPaise(gain, { signDisplay: "always" })}${bp === null ? "" : ` (${formatGainPercent(bp)})`}`;
}

function Amount({ value, className = "" }: { value: Paise; className?: string }) {
  return (
    <span className={`font-mono tabular-nums ${className}`}>{formatPaise(value)}</span>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-mono text-base tabular-nums">{children}</dd>
    </div>
  );
}

export async function InvestmentsScreen({
  scope,
  flags,
}: {
  scope: WorkspaceScope;
  flags: SearchParams;
}) {
  const [ctx, holdings] = await Promise.all([
    loadLedgerContext(scope),
    listHoldings(scope.id),
  ]);
  const manage = canManageSetup(scope);
  const showArchived = flags.archived === "show";
  const summaries = summarizeInvestmentAccounts(ctx.accounts, holdings);
  const totals = portfolioTotals(summaries);
  const archivedCount = holdings.filter((h) => h.status === "archived").length;
  const hasInvestmentAccount = ctx.accounts.some(
    (a) => a.type === "investment" && a.status === "active",
  );

  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Investments"
        description="Holdings you track by hand. Buying moves money into an investment; it isn't spending."
        actions={
          manage && hasInvestmentAccount ? (
            <Link
              href={scopePath(scope, "/investments/new")}
              className={buttonVariants({ size: "lg" })}
            >
              <Plus aria-hidden />
              New holding
            </Link>
          ) : null
        }
      />
      <div className="flex flex-col gap-6">
        {summaries.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No investment accounts yet.{" "}
            {manage ? (
              <>
                Add one (for example a demat or mutual fund account), then add holdings to
                it.{" "}
                <Link
                  href={scopePath(scope, "/accounts/new")}
                  className="font-medium text-foreground underline underline-offset-4"
                >
                  Add an account
                </Link>
              </>
            ) : (
              "Owners and admins can add them."
            )}
          </p>
        ) : (
          <>
            <Card>
              <CardHeader>
                <CardDescription>All investment accounts</CardDescription>
                <CardTitle className="text-2xl">
                  <Amount value={totals.marketPaise} />
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    {totals.anyValuation ? "market value" : "at cost"}
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <dl className="grid gap-3 text-sm sm:grid-cols-4">
                  <Stat label="Cost">{formatPaise(totals.costPaise)}</Stat>
                  <Stat label="Unrealized gain">
                    {gainText(totals.unrealizedPaise, totals.costPaise)}
                  </Stat>
                  <Stat label="Realized gain">
                    {formatPaise(totals.realizedPaise, { signDisplay: "always" })}
                  </Stat>
                  <Stat label="Dividends and interest">
                    {formatPaise(totals.incomePaise)}
                  </Stat>
                </dl>
                <p className="text-xs text-muted-foreground">
                  {ESTIMATE_NOTE} Gains use average cost and aren&apos;t a tax
                  calculation.
                </p>
              </CardContent>
            </Card>

            {summaries.map((s) => (
              <InvestmentAccountCard
                key={s.accountId}
                scope={scope}
                name={s.name}
                balance={s.balancePaise}
                unassigned={s.unassignedPaise}
                holdings={s.holdings.filter((h) => showArchived || h.status === "active")}
              />
            ))}
          </>
        )}

        {archivedCount > 0 ? (
          <Link
            href={`${scopePath(scope, "/investments")}${showArchived ? "" : "?archived=show"}`}
            className="text-sm text-muted-foreground underline underline-offset-4"
          >
            {showArchived
              ? "Hide archived holdings"
              : `Show archived holdings (${archivedCount})`}
          </Link>
        ) : null}
      </div>
    </>
  );
}

function InvestmentAccountCard({
  scope,
  name,
  balance,
  unassigned,
  holdings,
}: {
  scope: WorkspaceScope;
  name: string;
  balance: Paise;
  unassigned: Paise;
  holdings: HoldingView[];
}) {
  return (
    <section aria-label={name} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-heading text-base font-semibold">{name}</h2>
        <span className="text-sm text-muted-foreground">
          Balance at cost <Amount value={balance} className="text-foreground" />
        </span>
      </div>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <caption className="sr-only">Holdings in {name}</caption>
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              <th scope="col" className="p-3 font-medium">
                Holding
              </th>
              <th scope="col" className="p-3 text-right font-medium">
                Units
              </th>
              <th scope="col" className="p-3 text-right font-medium">
                Cost
              </th>
              <th scope="col" className="p-3 text-right font-medium">
                Market value
              </th>
              <th scope="col" className="p-3 text-right font-medium">
                Unrealized
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {holdings.map((h) => {
              const m = marketValue(h);
              return (
                <tr key={h.id}>
                  <th scope="row" className="p-3 text-left font-normal">
                    <Link
                      href={scopePath(scope, `/investments/${h.id}`)}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {h.name}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {ASSET_CLASS_LABELS[h.assetClass]}
                      {h.status === "archived" ? " · Archived" : ""}
                    </span>
                  </th>
                  <td className="p-3 text-right font-mono tabular-nums">
                    {formatUnits(h.unitsMicro)}
                  </td>
                  <td className="p-3 text-right">
                    <Amount value={h.costPaise} />
                  </td>
                  <td className="p-3 text-right">
                    <Amount value={m.valuePaise} />
                    <span className="block text-xs text-muted-foreground">
                      {m.estimated && h.valuedOn
                        ? `as of ${formatDate(h.valuedOn)}`
                        : "at cost"}
                    </span>
                  </td>
                  <td className="p-3 text-right font-mono tabular-nums">
                    {m.estimated
                      ? gainText(m.valuePaise - h.costPaise, h.costPaise)
                      : "—"}
                  </td>
                </tr>
              );
            })}
            {unassigned !== 0n ? (
              <tr>
                <th scope="row" className="p-3 text-left font-normal">
                  Not in a holding
                  <span className="block text-xs text-muted-foreground">
                    Opening balance or entries recorded without a holding
                  </span>
                </th>
                <td className="p-3 text-right">—</td>
                <td className="p-3 text-right">
                  <Amount value={unassigned} />
                </td>
                <td className="p-3 text-right">
                  <Amount value={unassigned} />
                </td>
                <td className="p-3 text-right">—</td>
              </tr>
            ) : null}
            {holdings.length === 0 && unassigned === 0n ? (
              <tr>
                <td colSpan={5} className="p-3 text-muted-foreground">
                  No holdings in this account yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export async function NewHoldingScreen({ scope }: { scope: WorkspaceScope }) {
  if (!canManageSetup(scope)) notFound();
  const ctx = await loadLedgerContext(scope);
  const accounts = ctx.activeAccounts.filter((a) => a.type === "investment");
  return (
    <>
      <ScopedHeader
        scope={scope}
        title="New holding"
        description="Something you invest in, such as a fund, a share or a fixed deposit."
      />
      <Card>
        <CardContent>
          {accounts.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Add an investment account first: holdings are kept in one.{" "}
              <Link
                href={scopePath(scope, "/accounts/new")}
                className="font-medium text-foreground underline underline-offset-4"
              >
                Add an account
              </Link>
            </p>
          ) : (
            <HoldingForm accounts={accounts.map((a) => ({ id: a.id, name: a.name }))} />
          )}
        </CardContent>
      </Card>
    </>
  );
}

const NOTICES: Record<string, string> = {
  created: "Holding created. Record a purchase below.",
  saved: "Holding saved.",
  bought: "Purchase recorded.",
  sold: "Sale recorded. The cost of the units sold uses their average cost.",
  income: "Income recorded.",
  valued: "Valuation saved.",
  adjusted: "Units adjusted.",
  archived: "Holding archived.",
};

const ENTRY_LABELS: Record<HoldingEntry["kind"], string> = {
  buy: "Bought",
  sell: "Sold",
  income: "Income",
  adjustment: "Units adjusted",
};

function entryAmount(e: HoldingEntry): string {
  switch (e.kind) {
    case "buy":
      return `${formatPaise(e.amountPaise)}${e.feesPaise > 0n ? ` + ${formatPaise(e.feesPaise)} fees` : ""}`;
    case "sell":
      return `${formatPaise(e.proceedsPaise)} received · cost ${formatPaise(e.amountPaise)}`;
    case "income":
      return formatPaise(e.amountPaise);
    case "adjustment":
      return "";
  }
}

export async function HoldingScreen({
  scope,
  holdingId,
  flags,
}: {
  scope: WorkspaceScope;
  holdingId: string;
  flags: SearchParams;
}) {
  const holding = /^[0-9a-f-]{36}$/i.test(holdingId)
    ? await getHolding(scope.id, holdingId)
    : null;
  if (!holding) notFound();
  const shared = scope.type !== "personal";
  const [ctx, entries, valuations, user, members] = await Promise.all([
    loadLedgerContext(scope),
    listHoldingEntries(scope.id, holding.id),
    listValuations(scope.id, holding.id),
    requireUser(),
    shared ? getMemberDirectory(scope.id) : Promise.resolve([]),
  ]);
  const money = ctx.activeAccounts
    .filter((a) => MONEY.includes(a.type))
    .map((a) => ({ id: a.id, name: a.name }));
  const active = holding.status === "active";
  const recordable = canRecord(scope) && active;
  const manage = canManageSetup(scope);
  const notice = Object.keys(NOTICES).find((k) => flags[k] === "1");
  const m = marketValue(holding);
  const avg = pricePerUnit(holding.costPaise, holding.unitsMicro);
  const who = (id: string) => {
    if (id === user.id) return "you";
    return members.find((x) => x.userId === id)?.displayName ?? "a former member";
  };

  return (
    <>
      <ScopedHeader
        scope={scope}
        title={holding.name}
        description={`${ASSET_CLASS_LABELS[holding.assetClass]} in ${ctx.accountNames.get(holding.accountId) ?? "an investment account"}.`}
      />
      <div className="flex flex-col gap-6">
        {notice ? (
          <Alert role="status">
            <CircleCheck aria-hidden />
            <AlertDescription>{NOTICES[notice]}</AlertDescription>
          </Alert>
        ) : null}

        <Card>
          <CardHeader>
            <CardDescription>
              {active ? "Active" : "Archived"}
              {holding.firstBoughtOn
                ? ` · first bought ${formatDate(holding.firstBoughtOn)}`
                : ""}
            </CardDescription>
            <CardTitle className="text-2xl">
              <Amount value={m.valuePaise} />
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {m.estimated && holding.valuedOn
                  ? `market value as of ${formatDate(holding.valuedOn)}`
                  : "at cost"}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <Stat label="Units">{formatUnits(holding.unitsMicro)}</Stat>
              <Stat label="Cost">{formatPaise(holding.costPaise)}</Stat>
              <Stat label="Average cost per unit">
                {avg === null ? "—" : formatPaise(avg)}
              </Stat>
              <Stat label="Unrealized gain">
                {m.estimated
                  ? gainText(m.valuePaise - holding.costPaise, holding.costPaise)
                  : "—"}
              </Stat>
              <Stat label="Realized gain">
                {formatPaise(holding.realizedPaise, { signDisplay: "always" })}
              </Stat>
              <Stat label="Dividends and interest">
                {formatPaise(holding.incomePaise)}
              </Stat>
            </dl>
            <p className="text-xs text-muted-foreground">
              <Info className="mr-1 inline size-3.5" aria-hidden />
              {ESTIMATE_NOTE} Units sold are costed at the average cost, which isn&apos;t
              a tax calculation.
            </p>
          </CardContent>
        </Card>

        {recordable ? (
          money.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Add a bank or cash account to buy, sell or receive income.
            </p>
          ) : (
            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>Buy</CardTitle>
                  <CardDescription>
                    Moves money from an account into this holding.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <BuyForm holdingId={holding.id} accounts={money} today={ctx.today} />
                </CardContent>
              </Card>
              {holding.unitsMicro > 0n ? (
                <Card>
                  <CardHeader>
                    <CardTitle>Sell</CardTitle>
                    <CardDescription>
                      Up to {formatUnits(holding.unitsMicro)} units. The difference from
                      their cost is a realized gain or loss.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <SellForm holdingId={holding.id} accounts={money} today={ctx.today} />
                  </CardContent>
                </Card>
              ) : null}
              <Card>
                <CardHeader>
                  <CardTitle>Dividend or interest</CardTitle>
                  <CardDescription>Paid out to a bank or cash account.</CardDescription>
                </CardHeader>
                <CardContent>
                  <IncomeForm holdingId={holding.id} accounts={money} today={ctx.today} />
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>Market value</CardTitle>
                  <CardDescription>
                    Your own estimate of what it&apos;s worth. Nothing is posted to the
                    ledger.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ValuationForm
                    holdingId={holding.id}
                    today={ctx.today}
                    hasUnits={holding.unitsMicro > 0n}
                  />
                </CardContent>
              </Card>
            </div>
          )
        ) : null}

        <section aria-labelledby="holding-history" className="flex flex-col gap-2">
          <h2 id="holding-history" className="font-heading text-base font-semibold">
            History
          </h2>
          {entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
          ) : (
            <ul className="flex flex-col divide-y rounded-xl border">
              {entries.map((e) => {
                const body = (
                  <>
                    <span className="flex flex-col">
                      <span>
                        {ENTRY_LABELS[e.kind]}
                        {e.kind !== "income"
                          ? ` ${formatUnits(e.unitsMicro < 0n ? -e.unitsMicro : e.unitsMicro)} units`
                          : ""}
                        {e.kind === "adjustment"
                          ? e.unitsMicro < 0n
                            ? " down"
                            : " up"
                          : ""}
                        {shared ? ` · by ${who(e.createdBy)}` : ""}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {formatDate(e.date)}
                        {e.reason
                          ? ` · ${e.reason}`
                          : e.description
                            ? ` · ${e.description}`
                            : ""}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span
                        className={`font-mono text-xs tabular-nums ${e.reversed ? "text-muted-foreground line-through" : ""}`}
                      >
                        {entryAmount(e)}
                      </span>
                      {e.reversed ? <Badge variant="outline">Reversed</Badge> : null}
                    </span>
                  </>
                );
                const cls =
                  "flex flex-wrap items-baseline justify-between gap-2 p-3 text-sm";
                return (
                  <li key={e.id}>
                    {e.journalId ? (
                      <Link
                        href={scopePath(scope, `/transactions/${e.journalId}`)}
                        className={`${cls} outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50`}
                      >
                        {body}
                      </Link>
                    ) : (
                      <div className={cls}>{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            To correct a purchase, sale or income, open it and reverse the transaction. A
            purchase whose units were later sold can be reversed after the sale.
          </p>
        </section>

        <section aria-labelledby="holding-valuations" className="flex flex-col gap-2">
          <h2 id="holding-valuations" className="font-heading text-base font-semibold">
            Valuations
          </h2>
          {valuations.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              None yet. Until you add one, market value is shown at cost.
            </p>
          ) : (
            <ul className="flex flex-col divide-y rounded-xl border">
              {valuations.map((v) => (
                <li
                  key={v.id}
                  className="flex flex-wrap items-baseline justify-between gap-2 p-3 text-sm"
                >
                  <span>
                    {formatDate(v.valuedOn)}
                    {shared ? (
                      <span className="text-xs text-muted-foreground">
                        {" "}
                        · by {who(v.createdBy)}
                      </span>
                    ) : null}
                  </span>
                  <Amount value={v.valuePaise} />
                </li>
              ))}
            </ul>
          )}
        </section>

        {manage && active ? (
          <section aria-labelledby="holding-manage" className="flex flex-col gap-4">
            <h2 id="holding-manage" className="font-heading text-base font-semibold">
              Manage holding
            </h2>
            <Card>
              <CardContent>
                <HoldingForm
                  accounts={[]}
                  existing={{
                    holdingId: holding.id,
                    name: holding.name,
                    assetClass: holding.assetClass,
                  }}
                />
              </CardContent>
            </Card>
            {canRecord(scope) ? (
              <Card>
                <CardHeader>
                  <CardTitle>Adjust units</CardTitle>
                  <CardDescription>
                    For a bonus issue, split or correction. The cost doesn&apos;t change,
                    so nothing is posted to the ledger.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <AdjustForm holdingId={holding.id} today={ctx.today} />
                </CardContent>
              </Card>
            ) : null}
            {holding.unitsMicro === 0n && holding.costPaise === 0n ? (
              <div>
                <ArchiveHoldingForm holdingId={holding.id} />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Sell the remaining units to archive this holding.
              </p>
            )}
          </section>
        ) : null}
      </div>
    </>
  );
}
