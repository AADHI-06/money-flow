import type { Metadata } from "next";
import { Suspense } from "react";

import { AccountForm } from "@/components/accounts/account-form";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { todayInTimeZone } from "@/lib/dates/today";
import { getMyProfile } from "@/modules/auth/profile-queries";
import { requireWorkspaceMembership } from "@/modules/workspaces/authorization";
import { getPersonalWorkspace } from "@/modules/workspaces/queries";

export const metadata: Metadata = { title: "Add account" };

export default function NewAccountPage() {
  return (
    <>
      <PageHeader
        title="Add account"
        description="Accounts hold money or record what you owe. Balances come only from recorded entries."
        context="personal"
      />
      <Card>
        <CardContent>
          <Suspense fallback={<Skeleton className="h-96" />}>
            <NewAccountForm />
          </Suspense>
        </CardContent>
      </Card>
    </>
  );
}

async function NewAccountForm() {
  const personal = await getPersonalWorkspace();
  await requireWorkspaceMembership(personal.id, "workspace.update_settings");
  const profile = await getMyProfile();
  return <AccountForm today={todayInTimeZone(profile.timezone)} />;
}
