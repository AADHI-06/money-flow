import type { Metadata } from "next";
import { Download } from "lucide-react";
import { Suspense } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { DeleteAccountForm } from "@/components/settings/delete-account-form";
import { ProfileForm } from "@/components/settings/profile-form";
import { Button } from "@/components/ui/button";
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
            after signing out.
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Your data</CardTitle>
          <CardDescription>
            A ZIP of CSV files: your profile, your Personal workspace, and your own
            contributions, shares and settlements in shared spaces.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            render={<a href="/api/account/export.zip" download />}
            variant="outline"
          >
            <Download aria-hidden />
            Download my data
          </Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Delete account</CardTitle>
          <CardDescription>
            Deletes your Personal workspace and everything in it, and your sign-in. You
            leave every shared space; what you recorded there stays, so the other
            members&apos; balances still add up, and is shown as &ldquo;Former
            member&rdquo;. If you own a shared space with other members, transfer
            ownership or close it first. Backups keep deleted data until they expire (up
            to 7 days).
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col">
          <DeleteAccountForm email={user.email ?? ""} />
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
