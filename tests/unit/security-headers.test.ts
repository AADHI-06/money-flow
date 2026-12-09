import { describe, expect, it } from "vitest";

import { contentSecurityPolicy, securityHeaders } from "@/config/security-headers";

/** ADR 0010 §4 and Q6 (a). */
const prod = {
  NODE_ENV: "production",
  NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
  NEXT_PUBLIC_APP_URL: "https://money.example",
};

function directives(policy: string) {
  return Object.fromEntries(
    policy.split("; ").map((d) => {
      const [name, ...values] = d.split(" ");
      return [name, values];
    }),
  );
}

describe("security headers", () => {
  it("locks scripts, frames, plugins and forms to this origin", () => {
    const d = directives(contentSecurityPolicy(prod));
    expect(d["default-src"]).toEqual(["'self'"]);
    expect(d["script-src"]).toEqual(["'self'", "'unsafe-inline'"]);
    expect(d["object-src"]).toEqual(["'none'"]);
    expect(d["frame-ancestors"]).toEqual(["'none'"]);
    expect(d["form-action"]).toEqual(["'self'"]);
    expect(d["base-uri"]).toEqual(["'self'"]);
    expect(d["upgrade-insecure-requests"]).toEqual([]);
  });

  it("allows only this environment's Supabase origin for connections", () => {
    const d = directives(contentSecurityPolicy(prod));
    expect(d["connect-src"]).toEqual([
      "'self'",
      "https://abcdefghijklmnopqrst.supabase.co",
      "wss://abcdefghijklmnopqrst.supabase.co",
    ]);
    const local = directives(
      contentSecurityPolicy({ NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54399" }),
    );
    expect(local["connect-src"]).toEqual([
      "'self'",
      "http://127.0.0.1:54399",
      "ws://127.0.0.1:54399",
    ]);
    expect(local["upgrade-insecure-requests"]).toBeUndefined();
    expect(directives(contentSecurityPolicy({}))["connect-src"]).toEqual(["'self'"]);
  });

  it("permits eval only in development", () => {
    expect(contentSecurityPolicy(prod)).not.toContain("unsafe-eval");
    expect(contentSecurityPolicy({ NODE_ENV: "development" })).toContain("'unsafe-eval'");
  });

  it("can report instead of enforce, and always sends HSTS", () => {
    const keys = (env: Record<string, string>) => securityHeaders(env).map((h) => h.key);
    expect(keys(prod)).toContain("Content-Security-Policy");
    expect(keys({ ...prod, CSP_REPORT_ONLY: "1" })).toContain(
      "Content-Security-Policy-Report-Only",
    );
    expect(
      securityHeaders(prod).find((h) => h.key === "Strict-Transport-Security")?.value,
    ).toBe("max-age=63072000; includeSubDomains");
  });
});
