"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getPublicEnv } from "@/config/env.public";
import { createClient } from "@/lib/supabase/server";
import { formError, type FormState, formSuccess } from "@/modules/auth/form-state";
import { consumeRateLimits, getClientIp } from "@/modules/auth/rate-limit";
import { toFieldErrors } from "@/modules/auth/schemas";
import { requireUser } from "@/modules/auth/session";

import { friendlyWorkspaceError } from "./errors";
import {
  changeRoleSchema,
  createSpaceSchema,
  invitationSchema,
  invitationTokenSchema,
  memberSchema,
  renameSpaceSchema,
} from "./schemas";
import { scopeForAction, type WorkspaceScope } from "./scope";
import { logEvent } from "@/lib/log";

/*
 * Shared-workspace server actions (ADR 0005). Each one re-checks membership
 * and role here; the database functions check them again, lock the
 * workspace and enforce the rank rules. Errors shown to users come only from
 * an allowlist of messages (errors.ts); anything else is generic and logged
 * by code only.
 */

const GENERIC = "Something went wrong. Please try again.";
const NO_ACCESS = "You do not have permission to do that here.";
const BUSY = "Too many attempts. Please wait a few minutes and try again.";
const LIMITER_DOWN = "This is temporarily unavailable. Please try again shortly.";

function dbFailure(fn: string, error: { code?: string; message: string }): string {
  const friendly = friendlyWorkspaceError(error.message);
  if (!friendly) logEvent("error", `${fn} failed`, { code: error.code });
  return friendly ?? GENERIC;
}

function revalidateSpace(scope: Pick<WorkspaceScope, "id">) {
  revalidatePath(`/spaces/${scope.id}`, "layout");
  revalidatePath("/duo");
  revalidatePath("/group");
  revalidatePath("/overview");
}

/** Link the inviter copies and shares (ADR 0005 Q1: no email delivery). */
function invitationLink(token: string): string {
  return new URL(`/invite/${token}`, getPublicEnv().NEXT_PUBLIC_APP_URL).toString();
}

export async function createSpaceAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = {
    type: String(formData.get("type") ?? ""),
    name: String(formData.get("name") ?? ""),
  };
  const parsed = createSpaceSchema.safeParse({
    ...values,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);

  const user = await requireUser();
  const limit = await consumeRateLimits([
    { rule: "workspace_create:user", identifier: user.id },
  ]);
  if (limit !== "allowed")
    return formError(limit === "limited" ? BUSY : LIMITER_DOWN, undefined, values);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_shared_workspace", {
    p_type: parsed.data.type,
    p_name: parsed.data.name,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error || !data)
    return formError(
      error ? dbFailure("create_shared_workspace", error) : GENERIC,
      undefined,
      values,
    );

  revalidatePath(`/${parsed.data.type}`);
  revalidatePath("/overview");
  redirect(`/spaces/${data}?created=1`);
}

export async function renameSpaceAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = { name: String(formData.get("name") ?? "") };
  const parsed = renameSpaceSchema.safeParse(values);
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);

  const scope = await scopeForAction(formData, "workspace.update_settings");
  if (!scope || scope.type === "personal") return formError(NO_ACCESS, undefined, values);

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_workspace", {
    p_workspace_id: scope.id,
    p_name: parsed.data.name,
  });
  if (error) return formError(dbFailure("update_workspace", error), undefined, values);
  revalidateSpace(scope);
  return formSuccess("Name saved.");
}

export async function closeSpaceAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  if (formData.get("confirm") !== "close")
    return formError(undefined, { confirm: "Type close to confirm." });
  const scope = await scopeForAction(formData, "workspace.close");
  if (!scope || scope.type === "personal") return formError(NO_ACCESS);

  const supabase = await createClient();
  const { error } = await supabase.rpc("close_workspace", { p_workspace_id: scope.id });
  if (error) return formError(dbFailure("close_workspace", error));
  revalidateSpace(scope);
  redirect(`/spaces/${scope.id}?closed=1`);
}

export async function leaveSpaceAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const scope = await scopeForAction(formData, "workspace.view");
  if (!scope || scope.type === "personal") return formError(NO_ACCESS);

  const supabase = await createClient();
  const { error } = await supabase.rpc("leave_workspace", { p_workspace_id: scope.id });
  if (error) return formError(dbFailure("leave_workspace", error));
  revalidatePath(`/${scope.type}`);
  revalidatePath("/overview");
  redirect(`/${scope.type}?left=1`);
}

export async function transferOwnershipAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = memberSchema.safeParse({ userId: formData.get("userId") });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error));
  const scope = await scopeForAction(formData, "workspace.transfer_ownership");
  if (!scope) return formError(NO_ACCESS);

  const supabase = await createClient();
  const { error } = await supabase.rpc("transfer_ownership", {
    p_workspace_id: scope.id,
    p_new_owner_id: parsed.data.userId,
  });
  if (error) return formError(dbFailure("transfer_ownership", error));
  revalidateSpace(scope);
  return formSuccess("Ownership transferred. You are now an admin.");
}

export async function changeRoleAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = changeRoleSchema.safeParse({
    userId: formData.get("userId"),
    role: formData.get("role"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error));
  const scope = await scopeForAction(formData, "members.change_role");
  if (!scope) return formError(NO_ACCESS);

  const supabase = await createClient();
  const { error } = await supabase.rpc("change_member_role", {
    p_workspace_id: scope.id,
    p_user_id: parsed.data.userId,
    p_role: parsed.data.role,
  });
  if (error) return formError(dbFailure("change_member_role", error));
  revalidateSpace(scope);
  return formSuccess("Role updated.");
}

export async function removeMemberAction(formData: FormData): Promise<void> {
  const parsed = memberSchema.safeParse({ userId: formData.get("id") });
  if (!parsed.success) return;
  const scope = await scopeForAction(formData, "members.remove");
  if (!scope) return;

  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_member", {
    p_workspace_id: scope.id,
    p_user_id: parsed.data.userId,
  });
  if (error) dbFailure("remove_member", error);
  revalidateSpace(scope);
}

export type InvitationState =
  | FormState
  | { status: "created"; link: string; expiresAt: string; email: string | null };

async function inviteLimit(): Promise<string | null> {
  const user = await requireUser();
  const limit = await consumeRateLimits([
    { rule: "invite_create:user", identifier: user.id },
  ]);
  if (limit === "allowed") return null;
  return limit === "limited" ? BUSY : LIMITER_DOWN;
}

/**
 * Creates an invitation and returns its link once. Only the hash is stored,
 * so the link cannot be shown again; resending issues a new one.
 */
export async function createInvitationAction(
  _prev: InvitationState,
  formData: FormData,
): Promise<InvitationState> {
  const values = {
    email: String(formData.get("email") ?? ""),
    role: String(formData.get("role") ?? ""),
  };
  const parsed = invitationSchema.safeParse(values);
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);

  const scope = await scopeForAction(formData, "members.invite");
  if (!scope) return formError(NO_ACCESS, undefined, values);
  const limited = await inviteLimit();
  if (limited) return formError(limited, undefined, values);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_invitation", {
    p_workspace_id: scope.id,
    p_email: parsed.data.email ?? "",
    p_role: parsed.data.role,
  });
  const row = data?.[0];
  if (error || !row)
    return formError(
      error ? dbFailure("create_invitation", error) : GENERIC,
      undefined,
      values,
    );

  revalidatePath(`/spaces/${scope.id}/members`);
  return {
    status: "created",
    link: invitationLink(row.token),
    expiresAt: row.expires_at,
    email: parsed.data.email,
  };
}

export async function resendInvitationAction(
  _prev: InvitationState,
  formData: FormData,
): Promise<InvitationState> {
  const id = formData.get("invitationId");
  if (typeof id !== "string") return formError(GENERIC);
  const scope = await scopeForAction(formData, "members.invite");
  if (!scope) return formError(NO_ACCESS);
  const limited = await inviteLimit();
  if (limited) return formError(limited);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("resend_invitation", {
    p_invitation_id: id,
  });
  const row = data?.[0];
  if (error || !row)
    return formError(error ? dbFailure("resend_invitation", error) : GENERIC);
  revalidatePath(`/spaces/${scope.id}/members`);
  return {
    status: "created",
    link: invitationLink(row.token),
    expiresAt: row.expires_at,
    email: null,
  };
}

export async function revokeInvitationAction(formData: FormData): Promise<void> {
  const id = formData.get("id");
  if (typeof id !== "string") return;
  const scope = await scopeForAction(formData, "members.invite");
  if (!scope) return;
  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_invitation", { p_invitation_id: id });
  if (error) dbFailure("revoke_invitation", error);
  revalidatePath(`/spaces/${scope.id}/members`);
}

async function respondLimit(): Promise<string | null> {
  const user = await requireUser();
  const limit = await consumeRateLimits([
    { rule: "invite_respond:user", identifier: user.id },
    { rule: "invite_respond:ip", identifier: await getClientIp() },
  ]);
  if (limit === "allowed") return null;
  return limit === "limited" ? BUSY : LIMITER_DOWN;
}

export async function acceptInvitationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = invitationTokenSchema.safeParse(formData.get("token"));
  if (!parsed.success) return formError("This invitation is invalid or has expired.");
  const limited = await respondLimit();
  if (limited) return formError(limited);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("accept_invitation", {
    p_token: parsed.data,
  });
  if (error || !data)
    return formError(error ? dbFailure("accept_invitation", error) : GENERIC);
  revalidatePath("/overview");
  revalidatePath("/duo");
  revalidatePath("/group");
  redirect(`/spaces/${data}?joined=1`);
}

export async function declineInvitationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = invitationTokenSchema.safeParse(formData.get("token"));
  if (!parsed.success) return formError("This invitation is invalid or has expired.");
  const limited = await respondLimit();
  if (limited) return formError(limited);

  const supabase = await createClient();
  const { error } = await supabase.rpc("decline_invitation", { p_token: parsed.data });
  if (error) return formError(dbFailure("decline_invitation", error));
  return formSuccess("Invitation declined. Nothing was shared.");
}
