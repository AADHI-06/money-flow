"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { logEvent } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { formError, type FormState } from "@/modules/auth/form-state";
import { consumeRateLimits } from "@/modules/auth/rate-limit";
import { requireUser } from "@/modules/auth/session";

/**
 * "Delete my account" (ADR 0010 §7). The database function leaves shared
 * spaces and deletes the Personal workspace in one transaction; only then is
 * the sign-in deleted through the service role. A failure after the first
 * step is safe to retry: the function is idempotent.
 */
const schema = z.object({ confirmEmail: z.string().trim().min(3).max(320) });

const OWNS_SHARED =
  "You own a shared space with other members. Transfer ownership or close it first, then try again.";
const UNAVAILABLE = "Your account could not be deleted right now. Please try again.";

export async function deleteAccountAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();
  const parsed = schema.safeParse({ confirmEmail: formData.get("confirmEmail") });
  const typed = parsed.success ? parsed.data.confirmEmail : "";
  if (!parsed.success || typed.toLowerCase() !== (user.email ?? "").toLowerCase()) {
    return formError(undefined, {
      confirmEmail: "Type the email address of this account.",
    });
  }

  const limit = await consumeRateLimits([
    { rule: "account_delete:user", identifier: user.id },
  ]);
  if (limit !== "allowed")
    return formError("Too many attempts. Please wait a few minutes and try again.");

  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_my_account", { p_confirm_email: typed });
  if (error) {
    if (/shared spaces you own/.test(error.message)) return formError(OWNS_SHARED);
    if (/email does not match/.test(error.message))
      return formError(undefined, {
        confirmEmail: "Type the email address of this account.",
      });
    logEvent("error", "delete_my_account failed", { code: error.code });
    return formError(UNAVAILABLE);
  }

  const { error: authError } = await createAdminClient().auth.admin.deleteUser(user.id);
  if (authError) {
    logEvent("error", "auth user deletion failed", { status: authError.status });
    return formError(UNAVAILABLE);
  }
  await supabase.auth.signOut();
  redirect("/login?deleted=1");
}
