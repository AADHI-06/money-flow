import type { EmailOtpType } from "@supabase/supabase-js";
import { type NextRequest, NextResponse } from "next/server";

import { safeRedirectPath } from "@/lib/auth/redirect";
import { createClient } from "@/lib/supabase/server";

const ALLOWED_TYPES: readonly EmailOtpType[] = [
  "email",
  "signup",
  "recovery",
  "email_change",
];

function isAllowedType(value: string | null): value is EmailOtpType {
  return value !== null && (ALLOWED_TYPES as readonly string[]).includes(value);
}

/**
 * Email link landing route for sign-up confirmation and password recovery.
 * Supports token-hash links (supabase/templates/*.html, works across devices)
 * and PKCE `code` links (same browser). `next` is restricted to same-origin
 * paths to prevent open redirects.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const tokenHash = params.get("token_hash");
  const type = params.get("type");
  const code = params.get("code");
  const fallback = type === "recovery" ? "/reset-password" : "/overview";
  const next = safeRedirectPath(params.get("next"), fallback);

  const supabase = await createClient();
  let ok = false;

  if (tokenHash && isAllowedType(type)) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    ok = !error;
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    ok = !error;
  }

  const destination = new URL(ok ? next : "/login?error=link_invalid", request.url);
  return NextResponse.redirect(destination);
}
