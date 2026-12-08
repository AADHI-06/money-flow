import { CircleCheck, HeartHandshake, Users } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ConfirmActionButton } from "@/components/accounts/confirm-action-button";
import { PageHeader } from "@/components/layout/page-header";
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
import { ContributionForm } from "@/components/workspaces/contribution-form";
import {
  CloseSpaceForm,
  CreateSpaceForm,
  InviteForm,
  LeaveSpaceForm,
  RenameSpaceForm,
  ResendInvitationButton,
  RoleForm,
  TransferOwnershipForm,
} from "@/components/workspaces/space-forms";
import { getRoute } from "@/config/navigation";
import { formatPaise } from "@/lib/money/paise";
import { assignableRoles, can } from "@/lib/permissions/roles";
import { listAccounts } from "@/modules/accounts/queries";
import { requireUser } from "@/modules/auth/session";
import { memberBalances, pairwiseBalances } from "@/modules/splits/queries";
import { loadLedgerContext } from "@/modules/transactions/context";
import { revokeInvitationAction, removeMemberAction } from "@/modules/workspaces/actions";
import {
  getMemberDirectory,
  type InvitationView,
  listInvitations,
} from "@/modules/workspaces/members";
import { getPersonalWorkspace, listMyWorkspaces } from "@/modules/workspaces/queries";
import { canRecord, scopePath, type WorkspaceScope } from "@/modules/workspaces/scope";

import { ScopedHeader } from "./scoped";

const ROLE_LABELS = { owner: "Owner", admin: "Admin", member: "Member" } as const;

type SearchParams = Record<string, string | string[] | undefined>;

/** /duo and /group: the caller's spaces of that type, plus a create form. */
export async function SpacesListScreen({
  type,
  flags,
}: {
  type: "duo" | "group";
  flags: SearchParams;
}) {
  const route = getRoute(type === "duo" ? "/duo" : "/group");
  const spaces = (await listMyWorkspaces()).filter((w) => w.type === type);
  const Icon = type === "duo" ? HeartHandshake : Users;
  return (
    <>
      <PageHeader title={route.label} description={route.description} context={type} />
      <div className="flex flex-col gap-6">
        {flags.left === "1" ? (
          <Alert role="status">
            <CircleCheck aria-hidden />
            <AlertDescription>You left the space.</AlertDescription>
          </Alert>
        ) : null}
        {spaces.length > 0 ? (
          <ul className="grid gap-4 sm:grid-cols-2" aria-label={`Your ${route.label}s`}>
            {spaces.map((s) => (
              <li key={s.id}>
                <Link
                  href={`/spaces/${s.id}`}
                  className="flex h-full items-center gap-3 rounded-xl border bg-card p-4 outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium">{s.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {ROLE_LABELS[s.role]}
                      {s.closed ? " · Closed" : ""}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {type === "duo"
              ? "A Duo is for exactly two people, like partners or flatmates. You invite the other person after creating it."
              : "A Group is for several people sharing costs or a pooled account. You invite members after creating it."}
          </p>
        )}
        <Card>
          <CardHeader>
            <CardTitle>{type === "duo" ? "Create a Duo" : "Create a Group"}</CardTitle>
            <CardDescription>
              You become its owner. Your Personal workspace stays private.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CreateSpaceForm type={type} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}

const INVITATION_STATE_LABELS: Record<InvitationView["state"], string> = {
  pending: "Pending",
  expired: "Expired",
  accepted: "Accepted",
  declined: "Declined",
  revoked: "Revoked",
};

export async function MembersScreen({ scope }: { scope: WorkspaceScope }) {
  const user = await requireUser();
  const manage = !scope.closed && can(scope.role, "members.invite", scope.type);
  const [members, invitations] = await Promise.all([
    getMemberDirectory(scope.id),
    manage ? listInvitations(scope.id) : Promise.resolve([]),
  ]);
  const active = members.filter((m) => m.status === "active");
  const former = members.filter((m) => m.status === "removed");
  const roles = assignableRoles(scope.role).filter(
    (r): r is "admin" | "member" => r !== "owner",
  );
  const rank = { member: 1, admin: 2, owner: 3 } as const;
  const pending = invitations.filter((i) => i.state === "pending");
  const duoFull = scope.type === "duo" && active.length + pending.length >= 2;

  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Members"
        description="Who can see and record in this space. Members never see each other's Personal workspaces or emails."
      />
      <div className="flex flex-col gap-6">
        <section aria-labelledby="members-heading">
          <h2 id="members-heading" className="mb-2 font-heading text-base font-semibold">
            Active members
          </h2>
          <ul className="divide-y rounded-xl border bg-card">
            {active.map((m) => {
              const self = m.userId === user.id;
              const canManageThis =
                manage && !self && rank[m.role] < rank[scope.role] && m.role !== "owner";
              return (
                <li
                  key={m.userId}
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{m.displayName}</span>
                    {self ? (
                      <span className="text-xs text-muted-foreground">(you)</span>
                    ) : null}
                    <Badge variant="outline">{ROLE_LABELS[m.role]}</Badge>
                  </div>
                  {canManageThis ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {scope.role === "owner" && m.role !== "owner" ? (
                        <RoleForm
                          userId={m.userId}
                          role={m.role as "admin" | "member"}
                          name={m.displayName}
                        />
                      ) : null}
                      <ConfirmActionButton
                        action={removeMemberAction}
                        id={m.userId}
                        label="Remove"
                        confirmLabel="Remove member"
                        description="They lose access now. Their past entries stay."
                        itemName={m.displayName}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>

        {manage ? (
          <Card>
            <CardHeader>
              <CardTitle>Invite someone</CardTitle>
              <CardDescription>
                {duoFull
                  ? "A Duo holds two people. Revoke the pending invitation or remove a member to invite someone else."
                  : "Create a single-use link that expires in 7 days and send it yourself."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <InviteForm roles={roles} full={duoFull} />
            </CardContent>
          </Card>
        ) : null}

        {manage && invitations.length > 0 ? (
          <section aria-labelledby="invitations-heading">
            <h2
              id="invitations-heading"
              className="mb-2 font-heading text-base font-semibold"
            >
              Invitations
            </h2>
            <ul className="divide-y rounded-xl border bg-card">
              {invitations.map((i) => {
                const actionable =
                  (i.state === "pending" || i.state === "expired") &&
                  rank[i.role] < rank[scope.role];
                return (
                  <li
                    key={i.id}
                    className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex flex-col">
                      <span className="text-sm">{i.email ?? "Open link"}</span>
                      <span className="text-xs text-muted-foreground">
                        {ROLE_LABELS[i.role]} · {INVITATION_STATE_LABELS[i.state]}
                        {i.state === "pending"
                          ? ` · expires ${new Date(i.expiresAt).toLocaleDateString("en-IN", { dateStyle: "medium" })}`
                          : ""}
                      </span>
                    </div>
                    {actionable ? (
                      <div className="flex flex-wrap items-start gap-2">
                        <ResendInvitationButton invitationId={i.id} />
                        {i.state === "pending" ? (
                          <ConfirmActionButton
                            action={revokeInvitationAction}
                            id={i.id}
                            label="Revoke"
                            confirmLabel="Revoke"
                            description="The link stops working."
                            itemName={i.email ?? "open link"}
                          />
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {former.length > 0 ? (
          <section aria-labelledby="former-heading">
            <h2 id="former-heading" className="mb-2 font-heading text-base font-semibold">
              Former members
            </h2>
            <p className="mb-2 text-sm text-muted-foreground">
              Kept so past entries stay attributed. They have no access.
            </p>
            <ul className="divide-y rounded-xl border bg-card">
              {former.map((m) => (
                <li key={m.userId} className="px-4 py-3 text-sm">
                  {m.displayName}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </>
  );
}

export async function SettingsScreen({
  scope,
  flags,
}: {
  scope: WorkspaceScope;
  flags: SearchParams;
}) {
  const [members, accounts, pairs, nets] = await Promise.all([
    getMemberDirectory(scope.id),
    listAccounts(scope.id),
    pairwiseBalances(scope.id),
    memberBalances(scope.id),
  ]);
  const user = await requireUser();
  const name = (id: string) =>
    id === user.id
      ? "You"
      : (members.find((m) => m.userId === id)?.displayName ?? "A former member");
  const owed = pairs.map(
    (p) =>
      `${name(p.debtorId)} ${p.debtorId === user.id ? "owe" : "owes"} ${
        p.creditorId === user.id ? "you" : name(p.creditorId)
      } ${formatPaise(p.amountPaise)}`,
  );
  const myNet = nets.find((n) => n.memberId === user.id)?.netPaise ?? 0n;
  const balanceNote =
    myNet > 0n
      ? `You are owed ${formatPaise(myNet)} from split expenses.`
      : myNet < 0n
        ? `You owe ${formatPaise(-myNet)} from split expenses.`
        : undefined;
  const owner = scope.role === "owner";
  const candidates = members
    .filter((m) => m.status === "active" && m.userId !== user.id)
    .map((m) => ({ id: m.userId, name: m.displayName }));
  const hasBalances = accounts.some(
    (a) => a.status === "active" && a.balancePaise !== 0n,
  );

  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Settings"
        description="Name, ownership and the space's lifecycle."
      />
      <div className="flex flex-col gap-6">
        {flags.closed === "1" ? (
          <Alert role="status">
            <CircleCheck aria-hidden />
            <AlertDescription>The space is closed.</AlertDescription>
          </Alert>
        ) : null}
        {!scope.closed && scope.role !== "member" ? (
          <Card>
            <CardHeader>
              <CardTitle>Name</CardTitle>
            </CardHeader>
            <CardContent>
              <RenameSpaceForm name={scope.name} />
            </CardContent>
          </Card>
        ) : null}

        {!scope.closed && owner && candidates.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>Transfer ownership</CardTitle>
              <CardDescription>
                Hand the space to another active member. You stay on as an admin.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <TransferOwnershipForm candidates={candidates} />
            </CardContent>
          </Card>
        ) : null}

        {!owner ? (
          <Card>
            <CardHeader>
              <CardTitle>Leave</CardTitle>
              <CardDescription>
                Stop being a member. You can only come back with a new invitation.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <LeaveSpaceForm name={scope.name} balanceNote={balanceNote} />
            </CardContent>
          </Card>
        ) : null}

        {!scope.closed && owner ? (
          <Card className="border-destructive/40">
            <CardHeader>
              <CardTitle>Close space</CardTitle>
              <CardDescription>
                Closing is permanent. Everyone keeps read-only access to the history;
                nothing new can be recorded and pending invitations are revoked.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <CloseSpaceForm hasBalances={hasBalances} owed={owed} />
            </CardContent>
          </Card>
        ) : null}

        {scope.role === "member" && !scope.closed ? (
          <p className="text-sm text-muted-foreground">
            Owners and admins manage the name and members.{" "}
            <Link
              href={scopePath(scope, "/members")}
              className="underline underline-offset-4"
            >
              See who&apos;s here
            </Link>
            .
          </p>
        ) : null}
      </div>
    </>
  );
}

export async function ContributionScreen({ scope }: { scope: WorkspaceScope }) {
  if (scope.type === "personal" || !canRecord(scope)) notFound();
  const [ctx, user, personal, members] = await Promise.all([
    loadLedgerContext(scope),
    requireUser(),
    getPersonalWorkspace(),
    getMemberDirectory(scope.id),
  ]);
  const personalAccounts = (await listAccounts(personal.id))
    .filter(
      (a) => a.status === "active" && ["bank", "cash", "other_asset"].includes(a.type),
    )
    .map((a) => ({ id: a.id, name: a.name }));
  const poolAccounts = ctx.accounts
    .filter(
      (a) => a.status === "active" && ["bank", "cash", "other_asset"].includes(a.type),
    )
    .map((a) => ({ id: a.id, name: a.name }));
  const others =
    scope.role === "member"
      ? []
      : members
          .filter((m) => m.status === "active" && m.userId !== user.id)
          .map((m) => ({ id: m.userId, name: m.displayName }));

  return (
    <>
      <ScopedHeader
        scope={scope}
        title="Add contribution"
        description="Money a member puts into a shared account. It is funding for the space, not income."
      />
      <Card>
        <CardContent>
          {poolAccounts.length === 0 ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-muted-foreground">
                This space needs a shared bank or cash account first.
              </p>
              {scope.role !== "member" ? (
                <Link
                  href={scopePath(scope, "/accounts/new")}
                  className={buttonVariants()}
                >
                  Add shared account
                </Link>
              ) : null}
            </div>
          ) : (
            <ContributionForm
              poolAccounts={poolAccounts}
              personalAccounts={personalAccounts}
              members={others}
              currentUserId={user.id}
              today={ctx.today}
            />
          )}
        </CardContent>
      </Card>
    </>
  );
}
