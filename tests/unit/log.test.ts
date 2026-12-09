import { describe, expect, it } from "vitest";

import { logRecord } from "@/lib/log";

/** ADR 0010 §6: logs never carry financial or personal data. */
describe("structured logging", () => {
  it("keeps only allowlisted fields", () => {
    const record = logRecord("error", "create_account failed", {
      code: "P0001",
      status: 500,
      amountPaise: 123456,
      description: "Rent to landlord",
      email: "a@example.test",
      token: "secret",
    });
    expect(record).toEqual({
      level: "error",
      event: "create_account failed",
      code: "P0001",
      status: 500,
    });
  });

  it("masks emails and long digit runs inside allowed strings", () => {
    const record = logRecord("warn", "x", {
      route: "/u/someone@example.test/9876543210",
    });
    expect(record.route).toBe("/u/[email]/[number]");
    expect(String(logRecord("info", "y", { code: "a".repeat(200) }).code)).toHaveLength(
      80,
    );
  });

  it("drops objects and non-finite numbers", () => {
    const record = logRecord("info", "z", {
      count: Number.NaN,
      ok: true,
      fn: { nested: "leak" } as unknown as string,
    });
    expect(record).toEqual({ level: "info", event: "z", count: "NaN", ok: true });
  });
});
