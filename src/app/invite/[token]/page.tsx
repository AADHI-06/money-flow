import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AuthCard, AuthFormSkeleton } from "@/components/auth/auth-card";
import { buttonVariants } from "@/components/ui/button";
import { InvitationResponse } from "@/components/workspaces/space-forms";
import { createClient } from "@/lib/supabase/server";
import { consumeRateLimits, getClientIp } from "@/modules/auth/rate-limit";
import { requireUser } from "@/modules/auth/session";
import { invitationTokenSchema } from "@/modules/workspaces/schemas";
import { logEvent } from "@/lib/log";

export const metadata: Metadata = { title: "Invitation" };

const ROLE_LABELS = { owner: "owner", admin: "an admin", member: "a member" } as const;

/**
 * Invitation landing page (ADR 0005 §4). Signed-out visitors are sent to
 * sign in by the proxy and come back here. The preview shows only the
 * space's name and type, the role and who invited them; nothing is shared
 * until they accept.
 */
export default function InvitePage({ params }: PageProps<"/invite/[token]">) {
  return (
    <Suspense
      fallback={
        <AuthCard title="Invitation">
          <AuthFormSkeleton />
        </AuthCard>
      }
    >
      <Invitation params={params} />
    </Suspense>
  );
}

function Invalid({ message }: { message: string }) {
  return (
    <AuthCard title="Invitation unavailable" description={message}>
      <Link href="/overview" className={buttonVariants({ variant: "outline" })}>
        Go to your overview
      </Link>
    </AuthCard>
  );
}

async function Invitation({ params }: Pick<PageProps<"/invite/[token]">, "params">) {
  await requireUser();
  const parsed = invitationTokenSchema.safeParse((await params).token);
  if (!parsed.success) {
    return <Invalid message="This invitation link is invalid or has expired." />;
  }

  const limit = await consumeRateLimits([
    { rule: "invite_respond:ip", identifier: await getClientIp() },
  ]);
  if (limit !== "allowed") {
    return (
      <Invalid
        message={
          limit === "limited"
            ? "Too many attempts. Please wait a few minutes and try again."
            : "This is temporarily unavailable. Please try again shortly."
        }
      />
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("preview_invitation", {
    p_token: parsed.data,
  });
  if (error) logEvent("error", "preview_invitation failed", { code: error.code });
  const invite = data?.[0];
  if (!invite) {
    return <Invalid message="This invitation link is invalid or has expired." />;
  }

  const kind = invite.workspace_type === "duo" ? "Duo" : "Group";
  if (invite.already_member) {
    return (
      <Invalid
        message={`You are already a member of the ${kind} “${invite.workspace_name}”.`}
      />
    );
  }
  if (invite.email_bound && !invite.email_matches) {
    return (
      <Invalid message="This invitation was sent to a different email address. Sign in with that address to accept it." />
    );
  }

  return (
    <AuthCard
      title={`Join “${invite.workspace_name}”`}
      description={`${invite.inviter_name} invited you to this ${kind} as ${ROLE_LABELS[invite.role]}.`}
    >
      <div className="flex flex-col gap-4 text-sm">
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          <li>Members see the space&apos;s shared accounts and entries.</li>
          <li>Your Personal workspace and email stay private.</li>
          <li>
            The invitation expires{" "}
            {new Date(invite.expires_at).toLocaleDateString("en-IN", {
              dateStyle: "medium",
            })}
            .
          </li>
        </ul>
        <InvitationResponse token={parsed.data} />
      </div>
    </AuthCard>
  );
}
