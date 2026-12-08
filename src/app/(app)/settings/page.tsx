import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { ProfileForm } from "@/components/settings/profile-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { DEFAULT_TIMEZONE } from "@/config/app";
import { getRoute } from "@/config/navigation";
import { createClient } from "@/lib/supabase/server";
import { timezoneOptions } from "@/modules/auth/profile";
import { requireUser } from "@/modules/auth/session";

const route = getRoute("/settings");

export const metadata: Metadata = { title: route.label, description: route.description };

export default function SettingsPage() {
  return (
    <>
      <PageHeader
        title={route.label}
        description={route.description}
        context={route.context}
      />
      <Suspense fallback={<SettingsSkeleton />}>
        <SettingsContent />
      </Suspense>
    </>
  );
}

async function SettingsContent() {
  const user = await requireUser();
  const supabase = await createClient();
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("display_name, timezone")
    .eq("id", user.id)
    .maybeSingle();
  if (error) throw new Error("Failed to load profile");

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
          <CardDescription>Your name and how dates are displayed.</CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileForm
            displayName={profile?.display_name ?? null}
            timezone={profile?.timezone ?? DEFAULT_TIMEZONE}
            timezones={timezoneOptions(profile?.timezone)}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Account</CardTitle>
          <CardDescription>Sign-in details for this account.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <div>
            <p className="text-muted-foreground">Email</p>
            <p className="font-medium">{user.email}</p>
          </div>
          <p className="text-muted-foreground">
            To change your password, use{" "}
            <a href="/forgot-password" className="underline underline-offset-4">
              reset password
            </a>{" "}
            after signing out. Data export and account deletion arrive in a later phase.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

function SettingsSkeleton() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-label="Loading settings">
      <Skeleton className="h-72" />
      <Skeleton className="h-36" />
    </div>
  );
}
