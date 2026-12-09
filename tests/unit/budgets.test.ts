import { describe, expect, it } from "vitest";

import {
  barPercent,
  BUDGET_STATE_LABELS,
  formatUtilization,
  goalBasisPoints,
  isBudgetState,
  monthlyAmountNeeded,
  monthsLeft,
} from "@/lib/money/budgets";
import { createBudgetSchema, limitField, parseLimits } from "@/modules/budgets/schemas";
import { depositSchema } from "@/modules/savings/schemas";

const KEY = "6f1b0f0e-4c5a-4a7b-9a3e-2f3b8c1d0e9a";
const CAT_A = "0b8f6b8e-1111-4c2a-8f00-000000000001";
const CAT_B = "0b8f6b8e-1111-4c2a-8f00-000000000002";

describe("budget presentation", () => {
  it("labels every state in words", () => {
    expect(BUDGET_STATE_LABELS).toEqual({
      under: "On track",
      warning: "Near limit",
      over: "Over budget",
    });
    expect(isBudgetState("over")).toBe(true);
    expect(isBudgetState(null)).toBe(false);
  });

  it("formats basis points as whole percentages, rounded down", () => {
    expect(formatUtilization(0)).toBe("0%");
    expect(formatUtilization(8499)).toBe("84%");
    expect(formatUtilization(10000)).toBe("100%");
    expect(formatUtilization(25050)).toBe("250%");
    expect(formatUtilization(-5)).toBe("0%");
  });

  it("caps bars at 0–100%", () => {
    expect(barPercent(5000)).toBe(50);
    expect(barPercent(25000)).toBe(100);
    expect(barPercent(-1)).toBe(0);
  });
});

describe("savings pace", () => {
  it("counts the current month and the target's month", () => {
    expect(monthsLeft("2026-12-09", "2026-12-31")).toBe(1);
    expect(monthsLeft("2026-12-09", "2027-03-01")).toBe(4);
    expect(monthsLeft("2026-12-09", "2026-12-08")).toBeNull();
  });

  it("rounds the monthly amount up to whole paise", () => {
    // ₹1,000.00 over 3 months: 33,334 paise a month (never short).
    expect(monthlyAmountNeeded(100_000n, 0n, "2026-12-09", "2027-02-28")).toBe(33_334n);
    expect(monthlyAmountNeeded(100_000n, 40_000n, "2026-12-09", "2027-02-28")).toBe(
      20_000n,
    );
    expect(monthlyAmountNeeded(100_000n, 100_000n, "2026-12-09", "2027-02-28")).toBe(0n);
    expect(monthlyAmountNeeded(100_000n, 150_000n, "2026-12-09", null)).toBeNull();
    expect(monthlyAmountNeeded(100_000n, 0n, "2026-12-09", "2026-11-30")).toBeNull();
  });

  it("never exceeds 100% progress and handles nothing saved", () => {
    expect(goalBasisPoints(100_000n, 0n)).toBe(0);
    expect(goalBasisPoints(300n, 100n)).toBe(3333);
    expect(goalBasisPoints(100_000n, 250_000n)).toBe(10000);
    expect(goalBasisPoints(100n, -5n)).toBe(0);
  });

  it("monthly amounts always cover the remainder (property check)", () => {
    for (let i = 0; i < 300; i++) {
      const target = BigInt(1 + Math.floor(Math.random() * 10_000_000));
      const saved = BigInt(Math.floor(Math.random() * Number(target)));
      const months = 1 + Math.floor(Math.random() * 60);
      const y = 2026 + Math.floor((11 + months - 1) / 12);
      const m = ((11 + months - 1) % 12) + 1;
      const target_date = `${y}-${String(m).padStart(2, "0")}-15`;
      expect(monthsLeft("2026-12-01", target_date)).toBe(months);
      const monthly = monthlyAmountNeeded(target, saved, "2026-12-01", target_date)!;
      const remaining = target - saved;
      expect(monthly * BigInt(months)).toBeGreaterThanOrEqual(remaining);
      expect((monthly - 1n) * BigInt(months)).toBeLessThan(remaining);
    }
  });
});

describe("budget form validation", () => {
  const base = {
    name: " Household ",
    period: "monthly",
    startMonth: "2026-12",
    startsOn: "",
    endsOn: "",
    overall: "5,000",
    warnAt: "80",
    idempotencyKey: KEY,
  };

  it("monthly budgets start on the first of the chosen month", () => {
    const r = createBudgetSchema.parse(base);
    expect(r).toMatchObject({
      name: "Household",
      startsOn: "2026-12-01",
      endsOn: null,
      overall: 500_000n,
      warnAt: 80,
    });
    expect(createBudgetSchema.safeParse({ ...base, startMonth: "2026-13" }).success).toBe(
      false,
    );
  });

  it("custom budgets need an ordered date range", () => {
    const custom = { ...base, period: "custom", startsOn: "2026-12-01" };
    expect(createBudgetSchema.parse({ ...custom, endsOn: "2027-01-31" })).toMatchObject({
      startsOn: "2026-12-01",
      endsOn: "2027-01-31",
    });
    const bad = createBudgetSchema.safeParse({ ...custom, endsOn: "2026-11-30" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.path).toEqual(["endsOn"]);
  });

  it("an empty overall limit means none; thresholds are 1–100", () => {
    expect(createBudgetSchema.parse({ ...base, overall: "" }).overall).toBeNull();
    for (const warnAt of ["0", "101", "8.5", "x"])
      expect(createBudgetSchema.safeParse({ ...base, warnAt }).success).toBe(false);
  });

  it("reads only allowed category limits and reports bad ones per field", () => {
    const fd = new FormData();
    fd.set(limitField(CAT_A), "1,500.50");
    fd.set(limitField(CAT_B), "");
    fd.set(limitField("not-allowed"), "100");
    expect(parseLimits(fd, [CAT_A, CAT_B])).toEqual({
      ok: true,
      limits: [{ categoryId: CAT_A, limitPaise: 150_050n }],
    });
    fd.set(limitField(CAT_B), "-3");
    const bad = parseLimits(fd, [CAT_A, CAT_B]);
    expect(bad.ok).toBe(false);
    expect(Object.keys(!bad.ok ? bad.errors : {})).toEqual([limitField(CAT_B)]);
  });
});

describe("deposit validation", () => {
  const base = {
    goalId: KEY,
    amount: "250",
    date: "2026-12-09",
    note: "",
    idempotencyKey: KEY,
  };

  it("splits the source into a space or a personal account", () => {
    expect(depositSchema.parse({ ...base, source: `space:${CAT_A}` })).toMatchObject({
      fromAccountId: CAT_A,
      personalAccountId: null,
      amount: 25_000n,
      note: null,
    });
    expect(depositSchema.parse({ ...base, source: `personal:${CAT_B}` })).toMatchObject({
      fromAccountId: null,
      personalAccountId: CAT_B,
    });
  });

  it("refuses a missing or malformed source", () => {
    for (const source of ["", CAT_A, "other:" + CAT_A, "space:nope"])
      expect(depositSchema.safeParse({ ...base, source }).success).toBe(false);
  });
});
