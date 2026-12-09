"use server";

import { redirect } from "next/navigation";

import { getPublicEnv } from "@/config/env.public";
import { safeRedirectPath } from "@/lib/auth/redirect";
import { LOGIN_PATH } from "@/lib/auth/routes";
import { createClient } from "@/lib/supabase/server";

import { formError, type FormState, formSuccess } from "./form-state";
import { consumeRateLimits, getClientIp } from "./rate-limit";
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
  toFieldErrors,
} from "./schemas";
import { logEvent } from "@/lib/log";

/*
 * Auth server actions. Rules (docs/SECURITY.md §2):
 *  - Validate input with Zod before calling Supabase.
 *  - Rate-limit by client IP and target email before calling Supabase.
 *  - Never reveal whether an email is registered (generic messages).
 *  - Never log emails, passwords, or tokens.
 */

const TOO_MANY = "Too many attempts. Please wait a few minutes and try again.";
const UNAVAILABLE = "Something went wrong. Please try again.";

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

function confirmUrl(next: string): string {
  const url = new URL("/auth/confirm", getPublicEnv().NEXT_PUBLIC_APP_URL);
  url.searchParams.set("next", next);
  return url.toString();
}

export async function signInAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = { email: field(formData, "email") };
  const parsed = signInSchema.safeParse({
    email: field(formData, "email"),
    password: field(formData, "password"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const { email, password } = parsed.data;

  const ip = await getClientIp();
  const limit = await consumeRateLimits([
    { rule: "sign_in:ip", identifier: ip },
    { rule: "sign_in:email", identifier: email },
  ]);
  if (limit !== "allowed") {
    return formError(limit === "limited" ? TOO_MANY : UNAVAILABLE, undefined, values);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    if (error.code === "email_not_confirmed") {
      return formError(
        "Confirm your email address first. Check your inbox for the link.",
        undefined,
        values,
      );
    }
    if (error.status === 429) return formError(TOO_MANY, undefined, values);
    if (error.code === "invalid_credentials") {
      return formError("Incorrect email or password.", undefined, values);
    }
    logEvent("error", "Sign-in failed", { code: error.code ?? error.status });
    return formError(UNAVAILABLE, undefined, values);
  }

  redirect(safeRedirectPath(field(formData, "next")));
}

export async function signUpAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = {
    displayName: field(formData, "displayName"),
    email: field(formData, "email"),
  };
  const parsed = signUpSchema.safeParse({
    displayName: field(formData, "displayName"),
    email: field(formData, "email"),
    password: field(formData, "password"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const { displayName, email, password } = parsed.data;

  const limit = await consumeRateLimits([
    { rule: "sign_up:ip", identifier: await getClientIp() },
  ]);
  if (limit !== "allowed") {
    return formError(limit === "limited" ? TOO_MANY : UNAVAILABLE, undefined, values);
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      // Keeps an invitation link (or other safe path) across email confirmation.
      emailRedirectTo: confirmUrl(safeRedirectPath(field(formData, "next"))),
      data: displayName ? { display_name: displayName } : {},
    },
  });

  if (error) {
    if (error.code === "weak_password") {
      return formError(
        undefined,
        { password: "Choose a stronger password that is not commonly used." },
        values,
      );
    }
    if (error.status === 429) return formError(TOO_MANY, undefined, values);
    // Supabase does not reveal existing accounts when confirmation is on;
    // keep the same neutral response for any other failure modes too.
    if (error.code !== "user_already_exists") {
      logEvent("error", "Sign-up failed", { code: error.code ?? error.status });
      return formError(UNAVAILABLE, undefined, values);
    }
  }

  if (data.session) redirect("/overview");

  return formSuccess(
    "Check your email for a confirmation link to finish creating your account.",
  );
}

export async function requestPasswordResetAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = { email: field(formData, "email") };
  const parsed = forgotPasswordSchema.safeParse(values);
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error), values);
  const { email } = parsed.data;

  const limit = await consumeRateLimits([
    { rule: "password_reset:ip", identifier: await getClientIp() },
    { rule: "password_reset:email", identifier: email },
  ]);
  if (limit !== "allowed") {
    return formError(limit === "limited" ? TOO_MANY : UNAVAILABLE);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: confirmUrl("/reset-password"),
  });
  if (error && error.status !== 429) {
    logEvent("error", "Password reset request failed", {
      code: error.code ?? error.status,
    });
  }

  // Identical response whether or not the account exists.
  return formSuccess(
    "If an account exists for that email, a password reset link is on its way.",
  );
}

export async function updatePasswordAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = resetPasswordSchema.safeParse({
    password: field(formData, "password"),
    confirmPassword: field(formData, "confirmPassword"),
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error));

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) {
    return formError("Your reset link has expired. Request a new one.");
  }

  const limit = await consumeRateLimits([
    { rule: "password_update:user", identifier: userData.user.id },
  ]);
  if (limit !== "allowed") {
    return formError(limit === "limited" ? TOO_MANY : UNAVAILABLE);
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code === "weak_password" || error.code === "same_password") {
      return formError(undefined, {
        password:
          error.code === "same_password"
            ? "Choose a password you have not used before."
            : "Choose a stronger password that is not commonly used.",
      });
    }
    if (error.code === "reauthentication_needed") {
      return formError("For security, sign in again or use a fresh reset link.");
    }
    logEvent("error", "Password update failed", { code: error.code ?? error.status });
    return formError(UNAVAILABLE);
  }

  redirect("/overview");
}

export async function signOutAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect(LOGIN_PATH);
}
