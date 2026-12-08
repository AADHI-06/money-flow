/** Default destination after sign-in. */
export const DEFAULT_AFTER_SIGN_IN = "/overview";

/**
 * Returns `candidate` only if it is a same-origin relative path; otherwise
 * `fallback`. Prevents open redirects via `?next=` parameters
 * (e.g. `//evil.example`, `/\evil.example`, `https://evil.example`).
 */
export function safeRedirectPath(
  candidate: string | null | undefined,
  fallback: string = DEFAULT_AFTER_SIGN_IN,
): string {
  if (!candidate || candidate.length > 2048) return fallback;
  if (!candidate.startsWith("/")) return fallback;
  // Protocol-relative or backslash tricks that browsers treat as another origin.
  if (candidate.startsWith("//") || candidate.startsWith("/\\")) return fallback;
  // Control characters (incl. encoded newlines/tabs that some parsers strip).
  if (/[\u0000-\u001f\u007f]/.test(candidate)) return fallback;
  try {
    const decoded = decodeURIComponent(candidate);
    if (decoded.startsWith("//") || decoded.startsWith("/\\")) return fallback;
  } catch {
    return fallback;
  }
  try {
    const base = "http://localhost";
    const url = new URL(candidate, base);
    if (url.origin !== base) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
