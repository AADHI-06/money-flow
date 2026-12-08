import "server-only";

import { parseServerEnv, type ServerEnv } from "./env.schema";

/**
 * Server-only environment variables, including the Supabase service-role key.
 *
 * The `server-only` import makes the build fail if this module is ever pulled
 * into a Client Component bundle. Never pass values from here to the client.
 */
let cached: ServerEnv | undefined;

export function getServerEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}
