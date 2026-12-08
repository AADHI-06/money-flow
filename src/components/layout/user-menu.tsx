import { requireUser } from "@/modules/auth/session";
import { createClient } from "@/lib/supabase/server";

import { UserMenuDropdown } from "./user-menu-dropdown";

/**
 * Signed-in user control. Verifies the session on the server; redirects to
 * sign-in if it is missing or revoked. Render inside <Suspense>.
 */
export async function UserMenu() {
  const user = await requireUser();
  const supabase = await createClient();
  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name")
    .eq("id", user.id)
    .maybeSingle();

  return (
    <UserMenuDropdown
      email={user.email ?? ""}
      displayName={profile?.display_name ?? null}
    />
  );
}

export function UserMenuSkeleton() {
  return <div className="size-8 animate-pulse rounded-full bg-muted" aria-hidden />;
}
