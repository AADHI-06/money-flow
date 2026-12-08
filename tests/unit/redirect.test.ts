import { describe, expect, it } from "vitest";

import { DEFAULT_AFTER_SIGN_IN, safeRedirectPath } from "@/lib/auth/redirect";

describe("safeRedirectPath", () => {
  it.each([
    ["/settings", "/settings"],
    ["/accounts?tab=bank#top", "/accounts?tab=bank#top"],
    ["/reset-password", "/reset-password"],
  ])("keeps same-origin path %s", (input, expected) => {
    expect(safeRedirectPath(input)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    "",
    "settings",
    "https://evil.example/phish",
    "//evil.example",
    "/\\evil.example",
    "/%2F%2Fevil.example",
    "/%5C%5Cevil.example",
    "javascript:alert(1)",
    "/ok\nSet-Cookie: x=1",
    "/ok\tpath",
    `/${"a".repeat(3000)}`,
    "/%E0%A4%A",
  ])("falls back for unsafe value %j", (input) => {
    expect(safeRedirectPath(input)).toBe(DEFAULT_AFTER_SIGN_IN);
  });

  it("uses a custom fallback", () => {
    expect(safeRedirectPath("//evil.example", "/login")).toBe("/login");
  });
});
