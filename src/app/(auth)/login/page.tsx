import type { Metadata } from "next";
import { Suspense } from "react";

import { AuthSwitchLink } from "@/components/auth/auth-switch-link";
import { AuthCard, AuthFormSkeleton } from "@/components/auth/auth-card";
import { LoginForm } from "@/components/auth/login-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <AuthCard
      title="Sign in"
      description="Welcome back. Sign in to your workspaces."
      footer={
        <>
          New here?{" "}
          <Suspense fallback={<span>Create an account</span>}>
            <AuthSwitchLink href="/signup">Create an account</AuthSwitchLink>
          </Suspense>
        </>
      }
    >
      {/* useSearchParams (next, error) is request-time data. */}
      <Suspense fallback={<AuthFormSkeleton />}>
        <LoginForm />
      </Suspense>
    </AuthCard>
  );
}
