import { connection, NextResponse } from "next/server";

import { logEvent } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Liveness check that also runs one real database query (ADR 0011).
 *
 * The free Supabase plan pauses a project after a week with too few database
 * queries, so the daily keep-alive workflow calls this endpoint. Public and
 * unauthenticated, it reveals up/down and nothing else: no version, project,
 * keys, counts or user data. The query reads one built-in category ID (no
 * user data) and its result is never returned.
 */
export async function GET() {
  await connection();
  const started = Date.now();
  let database = false;
  try {
    const { error } = await createAdminClient()
      .from("categories")
      .select("id")
      .is("workspace_id", null)
      .limit(1)
      .abortSignal(AbortSignal.timeout(3000));
    database = !error;
  } catch {
    database = false;
  }
  const durationMs = Date.now() - started;
  if (!database) logEvent("error", "health.database_unreachable", { durationMs });
  return NextResponse.json(
    {
      status: database ? "ok" : "degraded",
      checks: { database: database ? "ok" : "unreachable" },
    },
    { status: database ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
