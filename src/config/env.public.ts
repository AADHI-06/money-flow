import { parsePublicEnv, type PublicEnv } from "./env.schema";

/**
 * Browser-safe environment variables.
 *
 * Each NEXT_PUBLIC_ variable is referenced explicitly so Next.js can inline it
 * into client bundles (dynamic `process.env[key]` access is not inlined).
 * Validation is lazy so routes that do not touch Supabase still render when the
 * project is not yet configured.
 */
let cached: PublicEnv | undefined;

export function getPublicEnv(): PublicEnv {
  cached ??= parsePublicEnv({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  });
  return cached;
}
