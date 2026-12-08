import type { Metadata } from "next";

import { AuthCard } from "@/components/auth/auth-card";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";

export const metadata: Metadata = { title: "Choose a new password" };

/**
 * Reached from the recovery email via /auth/confirm, which establishes a
 * short-lived recovery session. The proxy sends visitors without a session
 * to sign in; updatePasswordAction re-verifies the user on the server.
 */
export default function ResetPasswordPage() {
  return (
    <AuthCard
      title="Choose a new password"
      description="Use a password you have not used before."
    >
      <ResetPasswordForm />
    </AuthCard>
  );
}
