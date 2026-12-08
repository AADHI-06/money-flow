import { describe, expect, it } from "vitest";

import { isLiability, summarizeBalances } from "@/modules/accounts/model";

describe("summarizeBalances (frozen definitions)", () => {
  const accounts = [
    { type: "bank", balancePaise: 5_000_00n },
    { type: "bank", balancePaise: 2_500_00n },
    { type: "cash", balancePaise: 300_00n },
    { type: "investment", balancePaise: 10_000_00n },
    { type: "other_asset", balancePaise: 150_00n },
    { type: "credit_card", balancePaise: 1_200_00n },
    { type: "loan", balancePaise: 4_000_00n },
    { type: "other_liability", balancePaise: 50_00n },
  ] as const;

  it("available balance = bank + cash only", () => {
    expect(summarizeBalances(accounts).availableBalance).toBe(7_800_00n);
  });

  it("net worth = bank + cash + investments + other assets − liabilities", () => {
    const s = summarizeBalances(accounts);
    expect(s.liabilities).toBe(5_250_00n);
    expect(s.netWorth).toBe(7_800_00n + 10_000_00n + 150_00n - 5_250_00n);
  });

  it("investments, credit limits and liabilities never raise available balance", () => {
    const s = summarizeBalances([
      { type: "investment", balancePaise: 1_00n },
      { type: "credit_card", balancePaise: 1_00n },
    ]);
    expect(s.availableBalance).toBe(0n);
  });

  it("handles an overdrawn bank account", () => {
    const s = summarizeBalances([
      { type: "bank", balancePaise: -500_00n },
      { type: "cash", balancePaise: 200_00n },
    ]);
    expect(s.availableBalance).toBe(-300_00n);
  });

  it("is zero for no accounts", () => {
    expect(summarizeBalances([]).netWorth).toBe(0n);
  });

  it("classifies liabilities", () => {
    expect(isLiability("credit_card")).toBe(true);
    expect(isLiability("loan")).toBe(true);
    expect(isLiability("bank")).toBe(false);
    expect(isLiability("investment")).toBe(false);
  });
});
