import "server-only";

import type { User } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { cache } from "react";

import { LOGIN_PATH } from "@/lib/auth/routes";
import { createClient } from "@/lib/supabase/server";

/**
 * Data Access Layer entry point for identity.
 *
 * `getUser()` asks Supabase Auth to validate the session, so revoked or
 * expired sessions are rejected (unlike reading the cookie alone). Cached per
 * request. Callers must render inside a <Suspense> boundary (Cache Components).
 */
export const getCurrentUser = cache(async (): Promise<User | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
});

/** Returns the signed-in user or redirects to the login page. */
export async function requireUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) redirect(LOGIN_PATH);
  return user;
}
