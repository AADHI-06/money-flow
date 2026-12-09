import { type NextRequest, NextResponse } from "next/server";

import { isEnvValidationError } from "@/config/env.schema";
import { safeRedirectPath } from "@/lib/auth/redirect";
import { isGuestOnlyPath, isPublicPath, LOGIN_PATH } from "@/lib/auth/routes";
import { redirectWithSession, updateSession } from "@/lib/supabase/proxy";

/**
 * Session refresh plus optimistic route gating.
 *
 * This is NOT the authorization boundary: every Server Component, Server
 * Action, and Route Handler that touches data re-verifies the user
 * (requireUser) and PostgreSQL RLS enforces access. The proxy only spares
 * signed-out visitors from loading app pages.
 */
export async function proxy(request: NextRequest) {
  let session;
  try {
    session = await updateSession(request);
  } catch (error) {
    if (isEnvValidationError(error)) {
      // Fail closed without echoing configuration values.
      console.error(error.message);
      return new NextResponse("Service is not configured. See README.md.", {
        status: 503,
      });
    }
    throw error;
  }

  const { response, userId } = session;
  const { pathname, search } = request.nextUrl;

  if (!userId && !isPublicPath(pathname)) {
    const params = new URLSearchParams();
    const next = safeRedirectPath(`${pathname}${search}`, "");
    if (next && next !== "/") params.set("next", next);
    return redirectWithSession(request, response, LOGIN_PATH, params);
  }

  if (userId && isGuestOnlyPath(pathname)) {
    return redirectWithSession(request, response, "/overview");
  }

  return response;
}

export const config = {
  matcher: [
    // Everything except static assets, image optimization, and the web app
    // manifest (browsers fetch it without cookies, so it must stay public).
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest)$).*)",
  ],
};
