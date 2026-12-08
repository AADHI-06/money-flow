import { describe, expect, it } from "vitest";

import { todayInTimeZone } from "@/lib/dates/today";
import {
  addMonths,
  lastNMonths,
  monthEnd,
  monthLabel,
  monthStart,
} from "@/lib/dates/months";

describe("month helpers", () => {
  it("finds month boundaries, including leap years", () => {
    expect(monthStart("2026-11-25")).toBe("2026-11-01");
    expect(monthEnd("2026-11-25")).toBe("2026-11-30");
    expect(monthEnd("2028-02-10")).toBe("2028-02-29");
    expect(monthEnd("2026-02-10")).toBe("2026-02-28");
  });

  it("adds months across year boundaries", () => {
    expect(addMonths("2026-11-01", 3)).toBe("2027-02-01");
    expect(addMonths("2026-01-15", -1)).toBe("2025-12-01");
    expect(addMonths("2026-03-01", -15)).toBe("2024-12-01");
  });

  it("lists the last N months oldest first", () => {
    expect(lastNMonths("2026-02-14", 4)).toEqual([
      "2025-11-01",
      "2025-12-01",
      "2026-01-01",
      "2026-02-01",
    ]);
  });

  it("labels months in English (India)", () => {
    expect(monthLabel("2026-11-01")).toMatch(/Nov/);
    expect(monthLabel("2026-11-01", "long")).toMatch(/November 2026/);
  });
});

describe("todayInTimeZone", () => {
  it("uses the user's timezone for the calendar date", () => {
    const instant = new Date("2026-11-24T20:00:00Z"); // 01:30 on 25 Nov in India
    expect(todayInTimeZone("Asia/Kolkata", instant)).toBe("2026-11-25");
    expect(todayInTimeZone("America/New_York", instant)).toBe("2026-11-24");
  });
});
