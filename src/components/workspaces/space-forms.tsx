"use client";

import { Check, Copy } from "lucide-react";
import { useActionState, useState } from "react";

import { useIdempotencyKey } from "@/components/accounts/use-idempotency-key";
import { FormField } from "@/components/forms/form-field";
import { FormMessage } from "@/components/forms/form-message";
import { SelectField } from "@/components/forms/select-field";
import { SubmitButton } from "@/components/forms/submit-button";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/modules/auth/form-state";
import {
  acceptInvitationAction,
  changeRoleAction,
  closeSpaceAction,
  createInvitationAction,
  createSpaceAction,
  declineInvitationAction,
  type InvitationState,
  leaveSpaceAction,
  renameSpaceAction,
  resendInvitationAction,
  transferOwnershipAction,
} from "@/modules/workspaces/actions";

import { ScopeField } from "./scope-context";

export function CreateSpaceForm({ type }: { type: "duo" | "group" }) {
  const [state, formAction, pending] = useActionState(createSpaceAction, IDLE);
  const { onSubmit, fieldName } = useIdempotencyKey();
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="flex flex-col gap-4 sm:flex-row sm:items-end"
      noValidate
    >
      <input type="hidden" name={fieldName} defaultValue="" />
      <input type="hidden" name="type" value={type} />
      <div className="flex-1">
        <FormMessage state={state} />
        <FormField
          label={type === "duo" ? "Duo name" : "Group name"}
          name="name"
          maxLength={100}
          placeholder={type === "duo" ? "e.g. Home with Priya" : "e.g. Flat 4B"}
          defaultValue={values?.name}
          error={errors?.name}
        />
      </div>
      <div className="sm:w-44">
        <SubmitButton pending={pending} pendingLabel="Creating…">
          {type === "duo" ? "Create Duo" : "Create Group"}
        </SubmitButton>
      </div>
    </form>
  );
}

/** Shows an invitation link once, with a copy button. */
function InvitationLink({
  state,
}: {
  state: Extract<InvitationState, { status: "created" }>;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3" role="status">
      <p className="text-sm font-medium">
        Invitation ready{state.email ? ` for ${state.email}` : ""}. Copy the link and send
        it yourself.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          readOnly
          value={state.link}
          aria-label="Invitation link"
          className="h-9 min-w-0 flex-1 rounded-lg border bg-background px-2.5 font-mono text-xs"
          onFocus={(e) => e.currentTarget.select()}
        />
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(state.link);
            setCopied(true);
          }}
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copied ? "Copied" : "Copy link"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        It works once and expires on{" "}
        {new Date(state.expiresAt).toLocaleDateString("en-IN", { dateStyle: "medium" })}.
        This is the only time the link is shown; resend to get a new one.
      </p>
    </div>
  );
}

const INVITE_IDLE: InvitationState = IDLE;

/**
 * Stays mounted when the space fills up, so the one-time link just created
 * is still shown after the page re-renders.
 */
export function InviteForm({
  roles,
  full = false,
}: {
  roles: ("admin" | "member")[];
  /** A Duo with a pending invitation: keep showing the link, hide the fields. */
  full?: boolean;
}) {
  const [state, formAction, pending] = useActionState(
    createInvitationAction,
    INVITE_IDLE,
  );
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  return (
    <div className="flex flex-col gap-4">
      {state.status === "created" ? <InvitationLink state={state} /> : null}
      {full ? null : (
        <form action={formAction} className="flex flex-col gap-4" noValidate>
          {state.status === "created" ? null : <FormMessage state={state} />}
          <ScopeField />
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <FormField
                label="Email (optional)"
                name="email"
                type="email"
                autoComplete="off"
                hint="With an email, only that confirmed address can accept. Without one, anyone signed in with the link can."
                defaultValue={values?.email}
                error={errors?.email}
              />
            </div>
            <SelectField
              label="Role"
              name="role"
              defaultValue={values?.role ?? "member"}
              error={errors?.role}
            >
              {roles.map((r) => (
                <option key={r} value={r}>
                  {r === "admin" ? "Admin" : "Member"}
                </option>
              ))}
            </SelectField>
          </div>
          <div className="sm:max-w-48">
            <SubmitButton pending={pending} pendingLabel="Creating…">
              Create invitation link
            </SubmitButton>
          </div>
        </form>
      )}
    </div>
  );
}

export function ResendInvitationButton({ invitationId }: { invitationId: string }) {
  const [state, formAction, pending] = useActionState(
    resendInvitationAction,
    INVITE_IDLE,
  );
  if (state.status === "created") return <InvitationLink state={state} />;
  return (
    <form action={formAction} className="flex flex-col items-end gap-1">
      <input type="hidden" name="invitationId" value={invitationId} />
      <ScopeField />
      <Button type="submit" variant="ghost" size="sm" disabled={pending}>
        {pending ? "Resending…" : "Resend"}
      </Button>
      {state.status === "error" && state.message ? (
        <span className="text-xs text-destructive" role="alert">
          {state.message}
        </span>
      ) : null}
    </form>
  );
}

export function RoleForm({
  userId,
  role,
  name,
}: {
  userId: string;
  role: "admin" | "member";
  name: string;
}) {
  const [state, formAction, pending] = useActionState(changeRoleAction, IDLE);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="userId" value={userId} />
      <ScopeField />
      <label className="sr-only" htmlFor={`role-${userId}`}>
        Role for {name}
      </label>
      <select
        id={`role-${userId}`}
        name="role"
        defaultValue={role}
        className="h-8 rounded-lg border border-input bg-transparent px-2 text-sm dark:bg-input/30"
      >
        <option value="admin">Admin</option>
        <option value="member">Member</option>
      </select>
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
      {state.status === "error" && state.message ? (
        <span className="text-xs text-destructive" role="alert">
          {state.message}
        </span>
      ) : state.status === "success" ? (
        <span className="text-xs text-muted-foreground" role="status">
          {state.message}
        </span>
      ) : null}
    </form>
  );
}

export function TransferOwnershipForm({
  candidates,
}: {
  candidates: { id: string; name: string }[];
}) {
  const [state, formAction, pending] = useActionState(transferOwnershipAction, IDLE);
  const [confirming, setConfirming] = useState(false);
  if (state.status === "success") return <FormMessage state={state} />;
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <FormMessage state={state} />
      <ScopeField />
      <SelectField label="New owner" name="userId" defaultValue={candidates[0]?.id}>
        {candidates.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </SelectField>
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">
            You will become an admin. Only the new owner can undo this.
          </span>
          <Button type="submit" variant="destructive" disabled={pending}>
            {pending ? "Transferring…" : "Confirm transfer"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <div>
          <Button type="button" variant="outline" onClick={() => setConfirming(true)}>
            Transfer ownership…
          </Button>
        </div>
      )}
    </form>
  );
}

export function RenameSpaceForm({ name }: { name: string }) {
  const [state, formAction, pending] = useActionState(renameSpaceAction, IDLE);
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  return (
    <form
      action={formAction}
      className="flex flex-col gap-4 sm:flex-row sm:items-end"
      noValidate
    >
      <ScopeField />
      <div className="flex-1">
        <FormMessage state={state} />
        <FormField
          label="Name"
          name="name"
          maxLength={100}
          defaultValue={name}
          error={errors?.name}
        />
      </div>
      <div className="sm:w-32">
        <SubmitButton pending={pending} pendingLabel="Saving…">
          Save
        </SubmitButton>
      </div>
    </form>
  );
}

export function CloseSpaceForm({
  hasBalances,
  owed = [],
}: {
  hasBalances: boolean;
  /** Unsettled member balances, as sentences ("Asha owes Ravi ₹450"). */
  owed?: string[];
}) {
  const [state, formAction, pending] = useActionState(closeSpaceAction, IDLE);
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  return (
    <form action={formAction} className="flex flex-col gap-3" noValidate>
      <FormMessage state={state} />
      <ScopeField />
      {hasBalances ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          Some shared accounts still have a balance. Closing keeps them as they are;
          settle them outside the app or record the movements first.
        </p>
      ) : null}
      {owed.length > 0 ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <p>
            Members haven&apos;t settled up. After closing, no settlements can be
            recorded:
          </p>
          <ul className="mt-1 list-disc pl-5">
            {owed.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <FormField
        label="Type close to confirm"
        name="confirm"
        autoComplete="off"
        error={errors?.confirm}
      />
      <div>
        <Button type="submit" variant="destructive" disabled={pending}>
          {pending ? "Closing…" : "Close this space"}
        </Button>
      </div>
    </form>
  );
}

export function LeaveSpaceForm({
  name,
  balanceNote,
}: {
  name: string;
  /** e.g. "You owe ₹300 from split expenses." */
  balanceNote?: string;
}) {
  const [state, formAction, pending] = useActionState(leaveSpaceAction, IDLE);
  const [confirming, setConfirming] = useState(false);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <FormMessage state={state} />
      <ScopeField />
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">
            You lose access to {name}. Entries you recorded stay, attributed to you.
            {balanceNote
              ? ` ${balanceNote} Your balance stays, and others can still record settlements with you, but you won't see it.`
              : ""}
          </span>
          <Button type="submit" variant="destructive" disabled={pending}>
            {pending ? "Leaving…" : "Leave"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <div>
          <Button type="button" variant="outline" onClick={() => setConfirming(true)}>
            Leave space…
          </Button>
        </div>
      )}
    </form>
  );
}

export function InvitationResponse({ token }: { token: string }) {
  const [acceptState, accept, accepting] = useActionState(acceptInvitationAction, IDLE);
  const [declineState, decline, declining] = useActionState(
    declineInvitationAction,
    IDLE,
  );
  if (declineState.status === "success") return <FormMessage state={declineState} />;
  return (
    <div className="flex flex-col gap-3">
      <FormMessage state={acceptState.status === "error" ? acceptState : declineState} />
      <div className="flex flex-wrap gap-2">
        <form action={accept}>
          <input type="hidden" name="token" value={token} />
          <Button type="submit" size="lg" disabled={accepting || declining}>
            {accepting ? "Joining…" : "Accept and join"}
          </Button>
        </form>
        <form action={decline}>
          <input type="hidden" name="token" value={token} />
          <Button
            type="submit"
            size="lg"
            variant="ghost"
            disabled={accepting || declining}
          >
            {declining ? "Declining…" : "Decline"}
          </Button>
        </form>
      </div>
    </div>
  );
}
