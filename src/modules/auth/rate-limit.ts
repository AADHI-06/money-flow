import "server-only";

import { createHash } from "node:crypto";

import { headers } from "next/headers";

import { createAdminClient } from "@/lib/supabase/admin";
import { logEvent } from "@/lib/log";

/**
 * Application-level rate limits for auth and invitation endpoints
 * (docs/SECURITY.md §2).
 * Backed by public.consume_rate_limit (service-role only). Identifiers are
 * SHA-256 hashed before leaving the server.
 */
export const AUTH_RATE_LIMITS = {
  "sign_in:ip": { limit: 30, windowSeconds: 15 * 60 },
  "sign_in:email": { limit: 10, windowSeconds: 15 * 60 },
  "sign_up:ip": { limit: 5, windowSeconds: 60 * 60 },
  "password_reset:ip": { limit: 5, windowSeconds: 60 * 60 },
  "password_reset:email": { limit: 3, windowSeconds: 60 * 60 },
  "password_update:user": { limit: 5, windowSeconds: 15 * 60 },
  // Phase 4 (ADR 0005): shared workspaces and invitations.
  "workspace_create:user": { limit: 10, windowSeconds: 60 * 60 },
  "invite_create:user": { limit: 30, windowSeconds: 60 * 60 },
  "invite_respond:user": { limit: 20, windowSeconds: 15 * 60 },
  "invite_respond:ip": { limit: 60, windowSeconds: 15 * 60 },
  // Phase 7 (ADR 0008 §5): CSV imports.
  "import_create:user": { limit: 20, windowSeconds: 60 * 60 },
  // Phase 10 (ADR 0010 §4, §7): CSV exports and the personal data export.
  "export:user": { limit: 60, windowSeconds: 60 * 60 },
  "data_export:user": { limit: 5, windowSeconds: 60 * 60 },
  "account_delete:user": { limit: 5, windowSeconds: 60 * 60 },
} as const;

export type RateLimitRule = keyof typeof AUTH_RATE_LIMITS;

export function hashIdentifier(value: string): string {
  return createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
}

/** Builds the stored bucket key; never contains a raw identifier. */
export function rateLimitKey(rule: RateLimitRule, identifier: string): string {
  return `${rule}:${hashIdentifier(identifier)}`;
}

/**
 * Best-effort client IP. On Vercel `x-forwarded-for` is set by the platform;
 * behind other proxies, configure them to overwrite (not append) this header.
 */
export async function getClientIp(): Promise<string> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || h.get("x-real-ip")?.trim() || "unknown";
}

export type RateLimitOutcome = "allowed" | "limited" | "unavailable";

/**
 * Consumes one hit for every (rule, identifier) pair.
 * - "limited": at least one limit is exceeded.
 * - "unavailable": the limiter could not be reached. Callers must refuse the
 *   request (fail closed) but should not claim the user hit a limit.
 */
export async function consumeRateLimits(
  checks: { rule: RateLimitRule; identifier: string }[],
): Promise<RateLimitOutcome> {
  try {
    const admin = createAdminClient();
    const results = await Promise.all(
      checks.map(({ rule, identifier }) =>
        admin.rpc("consume_rate_limit", {
          p_key: rateLimitKey(rule, identifier),
          p_limit: AUTH_RATE_LIMITS[rule].limit,
          p_window_seconds: AUTH_RATE_LIMITS[rule].windowSeconds,
        }),
      ),
    );
    if (results.some(({ error }) => error)) {
      logEvent("error", "Rate limiter unavailable");
      return "unavailable";
    }
    return results.every(({ data }) => data === true) ? "allowed" : "limited";
  } catch {
    logEvent("error", "Rate limiter unavailable");
    return "unavailable";
  }
}
