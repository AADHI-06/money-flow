import { connection, NextResponse } from "next/server";

import { getPublicEnv } from "@/config/env.public";
import { logEvent } from "@/lib/log";

/**
 * Liveness and dependency check for uptime monitoring (ADR 0010 §6).
 * Public and unauthenticated, so it reveals nothing beyond up/down and the
 * deployed build: no project, keys, counts or user data.
 */
export async function GET() {
  await connection();
  const started = Date.now();
  let database = false;
  try {
    const env = getPublicEnv();
    const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/health`, {
      headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY },
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    database = res.ok;
  } catch {
    database = false;
  }
  const durationMs = Date.now() - started;
  if (!database) logEvent("error", "health.supabase_unreachable", { durationMs });
  return NextResponse.json(
    {
      status: database ? "ok" : "degraded",
      checks: { supabase: database ? "ok" : "unreachable" },
      version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local",
    },
    { status: database ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
