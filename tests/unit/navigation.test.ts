import { describe, expect, it } from "vitest";

import {
  APP_ROUTES,
  getRoute,
  isRouteActive,
  MOBILE_PRIMARY_ROUTES,
} from "@/config/navigation";

describe("navigation config", () => {
  it("defines every Phase 0 placeholder route", () => {
    expect(APP_ROUTES.map((r) => r.href)).toEqual([
      "/overview",
      "/personal",
      "/duo",
      "/group",
      "/accounts",
      "/transactions",
      "/budgets",
      "/savings",
      "/imports",
      "/investments",
      "/analytics",
      "/settings",
    ]);
  });

  it("has unique hrefs and labels", () => {
    const hrefs = APP_ROUTES.map((r) => r.href);
    const labels = APP_ROUTES.map((r) => r.label);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("labels each dashboard with its own workspace context", () => {
    expect(getRoute("/overview").context).toBe("combined");
    expect(getRoute("/personal").context).toBe("personal");
    expect(getRoute("/duo").context).toBe("duo");
    expect(getRoute("/group").context).toBe("group");
  });

  it("keeps the mobile bottom navigation compact", () => {
    expect(MOBILE_PRIMARY_ROUTES.length).toBeGreaterThan(0);
    expect(MOBILE_PRIMARY_ROUTES.length).toBeLessThanOrEqual(5);
  });

  it("only references roadmap phases that exist", () => {
    for (const route of APP_ROUTES) {
      expect(route.plannedPhase).toBeGreaterThanOrEqual(1);
      expect(route.plannedPhase).toBeLessThanOrEqual(10);
    }
  });
});

describe("isRouteActive", () => {
  it("matches the exact path and nested paths", () => {
    expect(isRouteActive("/accounts", "/accounts")).toBe(true);
    expect(isRouteActive("/accounts/abc", "/accounts")).toBe(true);
  });

  it("does not match sibling paths sharing a prefix", () => {
    expect(isRouteActive("/accounts-archive", "/accounts")).toBe(false);
    expect(isRouteActive("/group", "/groups")).toBe(false);
  });
});
