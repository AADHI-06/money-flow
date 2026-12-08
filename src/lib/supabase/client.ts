import { createBrowserClient } from "@supabase/ssr";

import { getPublicEnv } from "@/config/env.public";
import type { Database } from "@/types/database";

/**
 * Supabase client for Client Components.
 *
 * Uses only the public anon key; every query is subject to PostgreSQL RLS.
 * Never use this client for privileged writes, and never trust data it returns
 * for authorization decisions on the server.
 */
export function createClient() {
  const env = getPublicEnv();
  return createBrowserClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );
}
