import type { Metadata } from "next";
import { Suspense } from "react";

import { AuthSwitchLink } from "@/components/auth/auth-switch-link";
import { AuthCard, AuthFormSkeleton } from "@/components/auth/auth-card";
import { SignupForm } from "@/components/auth/signup-form";

export const metadata: Metadata = { title: "Create account" };

export default function SignupPage() {
  return (
    <AuthCard
      title="Create your account"
      description="You get a private Personal workspace. You join shared spaces by invitation."
      footer={
        <>
          Already have an account?{" "}
          <Suspense fallback={<span>Sign in</span>}>
            <AuthSwitchLink href="/login">Sign in</AuthSwitchLink>
          </Suspense>
        </>
      }
    >
      {/* useSearchParams (next) is request-time data. */}
      <Suspense fallback={<AuthFormSkeleton />}>
        <SignupForm />
      </Suspense>
    </AuthCard>
  );
}
