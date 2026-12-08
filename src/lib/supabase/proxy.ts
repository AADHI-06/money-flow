import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

import { getPublicEnv } from "@/config/env.public";
import type { Database } from "@/types/database";

export interface SessionResult {
  response: NextResponse;
  /** Verified user id from the session JWT, or null when signed out. */
  userId: string | null;
}

/**
 * Refreshes the Supabase session cookies for this request (Next.js proxy).
 * Must run before any Server Component reads the session.
 *
 * `getClaims()` verifies the JWT signature, so the returned subject can be
 * trusted for *routing* decisions. Data access still goes through RLS.
 */
export async function updateSession(request: NextRequest): Promise<SessionResult> {
  const env = getPublicEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
          // Prevent CDNs from caching responses that carry auth cookies.
          for (const [key, value] of Object.entries(headers)) {
            response.headers.set(key, value);
          }
        },
      },
    },
  );

  // Do not run code between client creation and getClaims(): it can make
  // session refresh unreliable.
  const { data } = await supabase.auth.getClaims();
  const sub = data?.claims?.sub;

  return { response, userId: typeof sub === "string" ? sub : null };
}

/** Redirect that carries over any refreshed session cookies and headers. */
export function redirectWithSession(
  request: NextRequest,
  from: NextResponse,
  pathname: string,
  search?: URLSearchParams,
): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  url.search = search ? `?${search.toString()}` : "";
  const redirect = NextResponse.redirect(url);
  for (const cookie of from.cookies.getAll()) {
    redirect.cookies.set(cookie);
  }
  for (const key of ["cache-control", "expires", "pragma"]) {
    const value = from.headers.get(key);
    if (value) redirect.headers.set(key, value);
  }
  return redirect;
}
