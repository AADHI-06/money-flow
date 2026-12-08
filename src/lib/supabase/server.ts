import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { connection } from "next/server";

import { getPublicEnv } from "@/config/env.public";
import type { Database } from "@/types/database";

/**
 * Supabase client for Server Components, Server Actions, and Route Handlers.
 *
 * Acts as the signed-in user (anon key + session cookies), so RLS applies.
 * Create a new client per request; do not share it across requests.
 *
 * Cache Components: callers must render behind a <Suspense> boundary. Session
 * refresh happens in `src/proxy.ts`.
 */
export async function createClient() {
  const cookieStore = await cookies();
  // `cookies()` alone is not enough: Partial Prefetching prerenders each
  // linked route's shell per session, where cookies DO resolve. `connection()`
  // keeps all user-scoped Supabase work (auth checks read the clock, queries
  // hit the network) out of every prerender, including prefetches, so it runs
  // only for real requests. Must come before env validation and client setup.
  await connection();
  const env = getPublicEnv();

  return createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, options);
            }
          } catch {
            // Server Components cannot set cookies; the proxy refreshes
            // sessions before rendering, so this is safe to ignore.
          }
        },
      },
    },
  );
}
