import { describe, expect, it } from "vitest";

import {
  bucketCount,
  bucketStart,
  compareText,
  defaultBucket,
  financialYearStart,
  fitBucket,
  flowTotals,
  netWorthPeriod,
  periodLabel,
  previousPeriod,
  resolveRange,
  rollupCategories,
  samePeriodLastYear,
} from "@/modules/analytics/model";

const TODAY = "2026-12-09";

describe("analytics ranges (ADR 0009 §2)", () => {
  it("resolves presets to whole months", () => {
    expect(resolveRange({}, TODAY)).toMatchObject({
      preset: "this_month",
      from: "2026-12-01",
      to: "2026-12-31",
      bucket: "day",
      label: "December 2026",
    });
    expect(resolveRange({ range: "last_month" }, TODAY)).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(resolveRange({ range: "this_fy" }, TODAY)).toMatchObject({
      from: "2026-04-01",
      to: "2027-03-31",
      bucket: "month",
    });
    expect(resolveRange({ range: "this_fy" }, "2027-02-10").from).toBe("2026-04-01");
    expect(resolveRange({ range: "last_12_months" }, TODAY)).toMatchObject({
      from: "2026-01-01",
      to: "2026-12-31",
    });
  });

  it("accepts valid custom ranges and refuses bad ones", () => {
    expect(
      resolveRange({ range: "custom", from: "2026-10-03", to: "2026-10-09" }, TODAY),
    ).toMatchObject({ from: "2026-10-03", to: "2026-10-09", bucket: "day" });
    for (const [from, to, error] of [
      ["", "2026-10-09", "Choose a start and end date."],
      ["2026-02-30", "2026-03-01", "Choose a start and end date."],
      ["2026-10-09", "2026-10-03", "The start date must be on or before the end date."],
      ["2000-01-01", "2026-01-01", "Choose a range of at most 20 years."],
    ] as const) {
      expect(resolveRange({ range: "custom", from, to }, TODAY)).toMatchObject({
        error,
        preset: "this_month",
        from: "2026-12-01",
      });
    }
    // Unknown values fall back quietly.
    expect(resolveRange({ range: "forever", group: "hour" }, TODAY)).toMatchObject({
      preset: "this_month",
      bucket: "day",
      coarsened: false,
    });
  });

  it("groups like PostgreSQL date_trunc (weeks start on Monday)", () => {
    expect(bucketStart("2026-12-09", "week")).toBe("2026-12-07"); // a Wednesday
    expect(bucketStart("2026-12-07", "week")).toBe("2026-12-07");
    expect(bucketStart("2026-12-13", "week")).toBe("2026-12-07"); // Sunday
    expect(bucketStart("2026-12-09", "month")).toBe("2026-12-01");
    expect(bucketStart("2026-12-09", "year")).toBe("2026-01-01");
    expect(bucketCount("2026-12-01", "2026-12-31", "day")).toBe(31);
    expect(bucketCount("2026-12-01", "2026-12-31", "week")).toBe(5);
    expect(bucketCount("2026-04-01", "2027-03-31", "month")).toBe(12);
    expect(bucketCount("2026-04-01", "2027-03-31", "year")).toBe(2);
  });

  it("makes a too-fine grouping coarser, within the database's 400 groups", () => {
    expect(fitBucket("2025-01-01", "2026-12-31", "day")).toBe("week");
    expect(
      resolveRange(
        { range: "custom", from: "2010-01-01", to: "2026-12-31", group: "week" },
        TODAY,
      ),
    ).toMatchObject({ bucket: "month", coarsened: true });
    expect(defaultBucket("2026-01-01", "2026-03-31")).toBe("week");
    expect(defaultBucket("2020-01-01", "2026-12-31")).toBe("year");
  });

  it("compares with the previous period and the same period last year", () => {
    expect(previousPeriod({ from: "2026-12-01", to: "2026-12-31" })).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(previousPeriod({ from: "2026-03-01", to: "2026-03-31" })).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(previousPeriod({ from: "2026-04-01", to: "2027-03-31" })).toEqual({
      from: "2025-04-01",
      to: "2026-03-31",
    });
    expect(previousPeriod({ from: "2026-10-03", to: "2026-10-09" })).toEqual({
      from: "2026-09-26",
      to: "2026-10-02",
    });
    expect(samePeriodLastYear({ from: "2024-02-01", to: "2024-02-29" })).toEqual({
      from: "2023-02-01",
      to: "2023-02-28",
    });
    expect(samePeriodLastYear({ from: "2024-02-29", to: "2024-03-02" })).toEqual({
      from: "2023-02-28",
      to: "2023-03-02",
    });
    expect(netWorthPeriod({ from: "2026-12-01", to: "2026-12-31" })).toEqual({
      from: "2026-01-01",
      to: "2026-12-31",
    });
    expect(netWorthPeriod({ from: "2024-04-15", to: "2026-12-31" }).from).toBe(
      "2024-04-01",
    );
  });

  it("labels periods and differences in words", () => {
    expect(periodLabel({ from: "2026-04-01", to: "2027-03-31" })).toBe(
      "April 2026 – March 2027",
    );
    expect(periodLabel({ from: "2026-10-03", to: "2026-10-03" })).toBe("3 Oct 2026");
    expect(financialYearStart("2026-03-31")).toBe("2025-04-01");
    expect(compareText(5_200_00n, 1_000_00n, "November 2026")).toBe(
      "₹4,200.00 more than November 2026",
    );
    expect(compareText(0n, 1n, "last year")).toBe("₹0.01 less than last year");
    expect(compareText(7n, 7n, "last year")).toBe("Same as last year");
  });
});

describe("analytics roll-ups", () => {
  it("totals flows; cash flow is income minus consumption expenses (Q4)", () => {
    const totals = flowTotals([
      {
        bucketStart: "2026-10-01",
        incomePaise: 30_000_00n,
        expensePaise: 3_620_00n,
        investmentGainPaise: 0n,
      },
      {
        bucketStart: "2026-11-01",
        incomePaise: 0n,
        expensePaise: -400_00n,
        investmentGainPaise: 400_00n,
      },
    ]);
    expect(totals).toEqual({
      incomePaise: 30_000_00n,
      expensePaise: 3_220_00n,
      cashFlowPaise: 26_780_00n,
      investmentGainPaise: 400_00n,
    });
  });

  it("rolls subcategories into main categories, largest first", () => {
    const cats = [
      { id: "food", name: "Food", parentId: null },
      { id: "groceries", name: "Groceries", parentId: "food" },
      { id: "dining", name: "Dining out", parentId: "food" },
      { id: "rent", name: "Rent", parentId: null },
      { id: "orphan", name: "Orphan", parentId: "gone" },
    ];
    const groups = rollupCategories(
      [
        { kind: "expense", categoryId: "groceries", amountPaise: 300n },
        { kind: "expense", categoryId: "dining", amountPaise: 500n },
        { kind: "expense", categoryId: "food", amountPaise: 100n },
        { kind: "expense", categoryId: "rent", amountPaise: 800n },
        { kind: "expense", categoryId: null, amountPaise: 50n },
        { kind: "expense", categoryId: "orphan", amountPaise: 20n },
        { kind: "expense", categoryId: "deleted", amountPaise: 10n },
        { kind: "expense", categoryId: "rent", amountPaise: 0n },
        { kind: "income", categoryId: "rent", amountPaise: 999n },
      ],
      cats,
      "expense",
    );
    expect(groups.map((g) => [g.name, g.totalPaise])).toEqual([
      ["Food", 900n],
      ["Rent", 800n],
      ["Uncategorised", 50n],
      ["Orphan", 20n],
      ["Other", 10n],
    ]);
    expect(groups[0]!.children.map((c) => c.name)).toEqual(["Dining out", "Groceries"]);
  });
});
