/**
 * Route classification shared by the proxy and server code.
 * The proxy uses this only for optimistic redirects; authorization is always
 * re-checked on the server (requireUser) and enforced by RLS.
 */

/** Pages for signed-out visitors; signed-in users are sent to the app. */
export const GUEST_ONLY_PATHS = ["/login", "/signup", "/forgot-password"] as const;

/** Reachable without a session. */
export const PUBLIC_PATHS = [
  ...GUEST_ONLY_PATHS,
  "/auth/confirm",
  "/api/health",
] as const;

export const LOGIN_PATH = "/login";

function matches(pathname: string, paths: readonly string[]): boolean {
  return paths.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function isPublicPath(pathname: string): boolean {
  return matches(pathname, PUBLIC_PATHS);
}

export function isGuestOnlyPath(pathname: string): boolean {
  return matches(pathname, GUEST_ONLY_PATHS);
}
