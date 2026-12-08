import { describe, expect, it, vi } from "vitest";

import { isGuestOnlyPath, isPublicPath } from "@/lib/auth/routes";
import { hashIdentifier, rateLimitKey } from "@/modules/auth/rate-limit";

vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

describe("route classification", () => {
  it("treats auth pages and the email confirmation route as public", () => {
    for (const p of ["/login", "/signup", "/forgot-password", "/auth/confirm"]) {
      expect(isPublicPath(p)).toBe(true);
    }
  });

  it("protects app pages and the password reset page", () => {
    for (const p of ["/overview", "/settings", "/reset-password", "/loginx", "/"]) {
      expect(isPublicPath(p)).toBe(false);
    }
  });

  it("sends signed-in users away from guest-only pages but not from confirm", () => {
    expect(isGuestOnlyPath("/login")).toBe(true);
    expect(isGuestOnlyPath("/auth/confirm")).toBe(false);
    expect(isGuestOnlyPath("/reset-password")).toBe(false);
  });
});

describe("rate limit keys", () => {
  it("never contain the raw identifier", () => {
    const key = rateLimitKey("sign_in:email", "Asha@Example.test");
    expect(key).not.toContain("asha");
    expect(key).not.toContain("example");
    expect(key).toMatch(/^sign_in:email:[0-9a-f]{64}$/);
  });

  it("normalize case and whitespace before hashing", () => {
    expect(hashIdentifier(" A@B.test ")).toBe(hashIdentifier("a@b.test"));
  });

  it("separate rules for the same identifier", () => {
    expect(rateLimitKey("sign_in:ip", "1.2.3.4")).not.toBe(
      rateLimitKey("sign_up:ip", "1.2.3.4"),
    );
  });
});
