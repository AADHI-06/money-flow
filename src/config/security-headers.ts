/**
 * Security headers (ADR 0010 §4).
 *
 * The Content-Security-Policy is fixed (Q6 (a)): scripts only from this
 * origin, plus the inline bootstrap scripts Next.js and the theme switcher
 * need. React escapes output and `react/no-danger` forbids raw HTML, which is
 * what keeps 'unsafe-inline' safe enough here. The browser talks to Supabase
 * only for realtime notifications, so connect-src allows just this
 * environment's Supabase origin (HTTPS and WSS).
 *
 * CSP_REPORT_ONLY=1 sends it as Content-Security-Policy-Report-Only (used on
 * staging before enforcing).
 */
function supabaseOrigins(supabaseUrl: string | undefined): string[] {
  try {
    const url = new URL(supabaseUrl ?? "");
    const ws = `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}`;
    return [url.origin, ws];
  } catch {
    return [];
  }
}

type Env = Record<string, string | undefined>;

export function contentSecurityPolicy(env: Env): string {
  const dev = env.NODE_ENV === "development";
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // React's development build evaluates code; production never does.
    "script-src": ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...supabaseOrigins(env.NEXT_PUBLIC_SUPABASE_URL)],
    "manifest-src": ["'self'"],
    "worker-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  const policy = Object.entries(directives).map(([k, v]) => `${k} ${v.join(" ")}`);
  // Only where the app itself is served over HTTPS (staging and production).
  if (env.NEXT_PUBLIC_APP_URL?.startsWith("https://"))
    policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

export function securityHeaders(env: Env): { key: string; value: string }[] {
  return [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=()",
    },
    {
      key:
        env.CSP_REPORT_ONLY === "1"
          ? "Content-Security-Policy-Report-Only"
          : "Content-Security-Policy",
      value: contentSecurityPolicy(env),
    },
    // Ignored by browsers over plain HTTP (local and E2E); two years on HTTPS.
    { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  ];
}
