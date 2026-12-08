import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  SettleUpForm,
  LinkSettlementForm,
  ReverseSettlementForm,
} from "@/components/splits/settlement-forms";
import { SplitExpenseForm } from "@/components/splits/split-expense-form";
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
import { listAccounts } from "@/modules/accounts/queries";
import { requireUser } from "@/modules/auth/session";
import {
  listSettlements,
  memberBalances,
  myLinkedSettlementIds,
  pairwiseBalances,
} from "@/modules/splits/queries";
import { loadLedgerContext } from "@/modules/transactions/context";
import { getMemberDirectory, type MemberView } from "@/modules/workspaces/members";
import { getPersonalWorkspace } from "@/modules/workspaces/queries";
import { canRecord, scopePath, type WorkspaceScope } from "@/modules/workspaces/scope";

import { ScopedHeader } from "./scoped";

type SearchParams = Record<string, string | string[] | undefined>;

const MONEY = ["bank", "cash", "other_asset"];

function nameOf(members: MemberView[], userId: string, me: string): string {
  if (userId === me) return "You";
  const m = members.find((x) => x.userId === userId);
  if (!m) return "Former member";
  return m.status === "removed" ? `${m.displayName} (former member)` : m.displayName;
}

/** A balance in words, never colour alone. */
function netText(net: Paise): string {
  if (net > 0n) return `Is owed ${formatPaise(net)}`;
  if (net < 0n) return `Owes ${formatPaise(-net)}`;
  return "Settled up";
}

export async function SplitExpenseScreen({ scope }: { scope: WorkspaceScope }) {
  if (scope.type === "personal" || !canRecord(scope)) notFound();
  const [ctx, user, personal, members] = await Promise.all([
    loadLedgerContext(scope),
    requireUser(),
    getPersonalWorkspace(),
    getMemberDirectory(scope.id),
  ]);
  const personalAccounts = (await listAccounts(personal.id))
    .filter((a) => a.status === "active" && [...MONEY, "credit_card"].includes(a.type))
    .map((a) => ({ id: a.id, name: a.name }));
  const active = members
    .filter((m) => m.status === "active")
    .map((m) => ({ id: m.userId, name: m.displayName }));

  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Split an expense"
        description="Something one of you paid for personally, shared between members. It's recorded once, as shared spending."
      />
      <Card>
        <CardContent>
          <SplitExpenseForm
            members={active}
            currentUserId={user.id}
            canRecordForOthers={scope.role !== "member"}
            personalAccounts={personalAccounts}
            categories={ctx.activeCategories
              .filter((c) => c.kind === "expense")
              .map((c) => ({ id: c.id, name: c.name }))}
            today={ctx.today}
          />
        </CardContent>
      </Card>
    </>
  );
}

export async function BalancesScreen({
  scope,
  flags,
}: {
  scope: WorkspaceScope;
  flags: SearchParams;
}) {
  if (scope.type === "personal") notFound();
  const notice =
    flags.settled === "1"
      ? "Settlement recorded."
      : flags.reversed === "1"
        ? "Settlement reversed. The balance has been restored."
        : null;

  const [ctx, user, personal, members, nets, pairs, settlements] = await Promise.all([
    loadLedgerContext(scope),
    requireUser(),
    getPersonalWorkspace(),
    getMemberDirectory(scope.id),
    memberBalances(scope.id),
    pairwiseBalances(scope.id),
    listSettlements(scope.id),
  ]);
  const me = user.id;
  const [personalAccounts, linked] = await Promise.all([
    listAccounts(personal.id),
    myLinkedSettlementIds(
      personal.id,
      settlements.filter((s) => s.fromId === me || s.toId === me).map((s) => s.id),
    ),
  ]);
  const moneyAccounts = personalAccounts
    .filter((a) => a.status === "active" && MONEY.includes(a.type))
    .map((a) => ({ id: a.id, name: a.name }));
  const recordable = canRecord(scope);
  const myNet = nets.find((n) => n.memberId === me)?.netPaise ?? 0n;
  const active = members
    .filter(
      (m) =>
        m.status === "active" ||
        pairs.some((p) => p.debtorId === m.userId || p.creditorId === m.userId),
    )
    .map((m) => ({ id: m.userId, name: m.displayName }));

  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Balances"
        description="Who owes whom from split expenses, and settlements between members. Pooled accounts are separate."
        actions={
          <Link
            href={scopePath(scope, "/splits/new")}
            className={buttonVariants({ size: "lg" })}
          >
            Split an expense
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

        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardDescription>Your balance</CardDescription>
              <CardTitle className="text-2xl">
                {myNet > 0n
                  ? `You are owed ${formatPaise(myNet)}`
                  : myNet < 0n
                    ? `You owe ${formatPaise(-myNet)}`
                    : "You're settled up"}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Who owes whom</CardTitle>
            </CardHeader>
            <CardContent>
              {pairs.length === 0 ? (
                <p className="text-sm text-muted-foreground">Everyone is settled up.</p>
              ) : (
                <ul className="flex flex-col gap-1.5 text-sm" aria-label="Amounts owed">
                  {pairs.map((p) => (
                    <li
                      key={`${p.debtorId}-${p.creditorId}`}
                      className="flex justify-between gap-3"
                    >
                      <span>
                        {nameOf(members, p.debtorId, me)}{" "}
                        {p.debtorId === me ? "owe" : "owes"}{" "}
                        {p.creditorId === me ? "you" : nameOf(members, p.creditorId, me)}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatPaise(p.amountPaise)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        {nets.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>Member balances</CardTitle>
              <CardDescription>
                What each member paid for split expenses, their share of them, and the
                result after settlements.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Net balance per member</caption>
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th scope="col" className="py-1.5 font-medium">
                      Member
                    </th>
                    <th scope="col" className="py-1.5 text-right font-medium">
                      Paid
                    </th>
                    <th scope="col" className="py-1.5 text-right font-medium">
                      Share
                    </th>
                    <th scope="col" className="py-1.5 text-right font-medium">
                      Balance
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {nets.map((n) => (
                    <tr key={n.memberId} className="border-b last:border-0">
                      <th scope="row" className="py-1.5 text-left font-normal">
                        {nameOf(members, n.memberId, me)}
                      </th>
                      <td className="py-1.5 text-right font-mono tabular-nums">
                        {formatPaise(n.paidPaise)}
                      </td>
                      <td className="py-1.5 text-right font-mono tabular-nums">
                        {formatPaise(n.sharePaise)}
                      </td>
                      <td className="py-1.5 text-right">{netText(n.netPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        ) : null}

        {recordable && pairs.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>Settle up</CardTitle>
              <CardDescription>
                Record money paid between members, in full or in part. It reduces what is
                owed and is never income or expense.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <SettleUpForm
                members={active}
                currentUserId={me}
                canRecordForOthers={scope.role !== "member"}
                pairs={pairs.map((p) => ({
                  ...p,
                  amountPaise: p.amountPaise.toString(),
                }))}
                personalAccounts={moneyAccounts}
                today={ctx.today}
              />
            </CardContent>
          </Card>
        ) : null}

        <section aria-labelledby="settlements-heading" className="flex flex-col gap-2">
          <h2 id="settlements-heading" className="font-heading text-base font-semibold">
            Settlement history
          </h2>
          {settlements.length === 0 ? (
            <p className="text-sm text-muted-foreground">No settlements yet.</p>
          ) : (
            <ul className="flex flex-col divide-y rounded-xl border">
              {settlements.map((s) => {
                const party = s.fromId === me || s.toId === me;
                return (
                  <li
                    key={s.id}
                    className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start"
                  >
                    <div className="flex flex-1 flex-col gap-0.5">
                      <p className="text-sm">
                        {nameOf(members, s.fromId, me)} paid{" "}
                        {s.toId === me ? "you" : nameOf(members, s.toId, me)}{" "}
                        <span className="font-mono tabular-nums">
                          {formatPaise(s.amountPaise)}
                        </span>
                        {s.status === "reversed" ? (
                          <Badge variant="outline" className="ml-2">
                            Reversed
                          </Badge>
                        ) : null}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(s.date)}
                        {s.note ? ` · ${s.note}` : ""}
                        {s.createdBy !== s.fromId && s.createdBy !== s.toId
                          ? ` · recorded by ${nameOf(members, s.createdBy, me)}`
                          : ""}
                        {s.reason ? ` · Reason: ${s.reason}` : ""}
                        {party && linked.has(s.id) ? " · In your personal account" : ""}
                      </p>
                    </div>
                    {recordable && s.status === "posted" ? (
                      <div className="flex flex-col gap-2 sm:items-end">
                        {party && !linked.has(s.id) ? (
                          <LinkSettlementForm
                            settlementId={s.id}
                            accounts={moneyAccounts}
                            paid={s.fromId === me}
                          />
                        ) : null}
                        {s.createdBy === me ? (
                          <ReverseSettlementForm settlementId={s.id} />
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
