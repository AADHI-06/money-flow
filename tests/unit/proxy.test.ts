import { NextRequest, NextResponse } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { EnvValidationError } from "@/config/env.schema";
import type * as ProxyModule from "@/lib/supabase/proxy";

// Each test sets its own implementation (no mockReset: in Vitest 5 it makes a
// handled async throw from the mock fail the test).
const updateSession = vi.fn();

vi.mock("@/lib/supabase/proxy", async (importOriginal) => {
  const actual = await importOriginal<typeof ProxyModule>();
  return { ...actual, updateSession: (req: NextRequest) => updateSession(req) };
});

const { proxy } = await import("@/proxy");

function request(path: string) {
  return new NextRequest(new URL(path, "http://localhost:3000"));
}

function signedIn(userId: string | null) {
  updateSession.mockImplementation(async (req: NextRequest) => ({
    response: NextResponse.next({ request: req }),
    userId,
  }));
}

describe("proxy (optimistic routing only)", () => {
  it("redirects signed-out visitors from app pages to login with a safe next", async () => {
    signedIn(null);
    const res = await proxy(request("/accounts?tab=bank"));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/accounts?tab=bank");
  });

  it("lets signed-out visitors reach public auth pages", async () => {
    signedIn(null);
    for (const path of [
      "/login",
      "/signup",
      "/forgot-password",
      "/auth/confirm?code=x",
    ]) {
      const res = await proxy(request(path));
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("requires a session for the password reset page", async () => {
    signedIn(null);
    const res = await proxy(request("/reset-password"));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });

  it("sends signed-in users from guest-only pages to the overview", async () => {
    signedIn("00000000-0000-4000-8000-000000000001");
    const res = await proxy(request("/login"));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/overview");
  });

  it("passes signed-in users through to app pages", async () => {
    signedIn("00000000-0000-4000-8000-000000000001");
    const res = await proxy(request("/settings"));
    expect(res.headers.get("location")).toBeNull();
  });

  it("carries refreshed session cookies onto redirects", async () => {
    updateSession.mockImplementation(async (req: NextRequest) => {
      const response = NextResponse.next({ request: req });
      response.cookies.set("sb-test-auth-token", "refreshed");
      response.headers.set("cache-control", "private, no-store");
      return { response, userId: null };
    });
    const res = await proxy(request("/overview"));
    expect(res.cookies.get("sb-test-auth-token")?.value).toBe("refreshed");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("fails closed with 503 when Supabase is not configured", async () => {
    updateSession.mockImplementation(async () => {
      throw new EnvValidationError("public", ["X is required"]);
    });
    const res = await proxy(request("/overview"));
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("X is required");
  });
});
