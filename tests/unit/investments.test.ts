import { describe, expect, it } from "vitest";

import {
  averageCost,
  formatGainPercent,
  formatUnits,
  gainBasisPoints,
  parseUnits,
  pricePerUnit,
  unitsFromDb,
  unitsToInput,
  unitsToRpc,
  valueAtPrice,
} from "@/lib/money/units";
import {
  type HoldingView,
  marketValue,
  portfolioTotals,
  summarizeInvestmentAccounts,
} from "@/modules/investments/model";
import {
  adjustSchema,
  buySchema,
  createHoldingSchema,
  sellSchema,
  valuationSchema,
} from "@/modules/investments/schemas";
import { friendlyWorkspaceError } from "@/modules/workspaces/errors";

const U = 1_000_000n;
const ID = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

describe("units (ADR 0009 Q3: 6 decimal places)", () => {
  it("parses typed units exactly", () => {
    expect(parseUnits("12")).toEqual({ ok: true, micro: 12n * U });
    expect(parseUnits("0.5")).toEqual({ ok: true, micro: 500_000n });
    expect(parseUnits("1,250.123456")).toEqual({ ok: true, micro: 1_250_123_456n });
    expect(parseUnits(" 0.000001 ")).toEqual({ ok: true, micro: 1n });
    expect(parseUnits("-3", { allowNegative: true })).toEqual({
      ok: true,
      micro: -3n * U,
    });
  });

  it("rejects what can't be stored exactly", () => {
    expect(parseUnits("")).toMatchObject({ ok: false });
    expect(parseUnits("0")).toMatchObject({
      ok: false,
      error: "Enter more than zero units.",
    });
    expect(parseUnits("1.1234567")).toMatchObject({
      error: "Use at most 6 decimal places.",
    });
    expect(parseUnits("-1")).toMatchObject({
      error: "Enter a positive number of units.",
    });
    expect(parseUnits("1e3")).toMatchObject({ ok: false });
    expect(parseUnits("abc")).toMatchObject({ ok: false });
    expect(parseUnits("9000000001")).toMatchObject({ error: "That is too many units." });
  });

  it("formats and round-trips", () => {
    expect(formatUnits(12_500_000n)).toBe("12.5");
    expect(formatUnits(1_234_567n * U)).toBe("12,34,567");
    expect(formatUnits(1n)).toBe("0.000001");
    expect(formatUnits(-2n * U)).toBe("−2");
    expect(unitsToInput(-1_234_500_000n)).toBe("-1234.5");
    expect(unitsFromDb("42")).toBe(42n);
    expect(unitsFromDb(7)).toBe(7n);
    expect(() => unitsFromDb("1.5")).toThrow();
    expect(() => unitsToRpc(9_000_000_000_000_001n)).toThrow();
  });

  it("values units at a price, rounding half up to the paisa", () => {
    // 2.5 units at ₹100.01 = ₹250.025 → ₹250.03
    expect(valueAtPrice(2_500_000n, 10_001n)).toBe(25_003n);
    expect(valueAtPrice(3n * U, 0n)).toBe(0n);
    expect(pricePerUnit(1_000_00n, 3n * U)).toBe(33_333n);
    expect(pricePerUnit(1n, 0n)).toBeNull();
  });

  it("matches the database's average cost (half up, all units take the rest)", () => {
    expect(averageCost(1_600_00n, 15n * U, 6n * U)).toBe(640_00n);
    expect(averageCost(960_00n, 9n * U, U)).toBe(106_67n);
    expect(averageCost(853_33n, 8n * U, 8n * U)).toBe(853_33n);
    expect(averageCost(1n, 3n * U, U)).toBe(0n); // 0.33 paise → 0; the DB refuses this sale
    expect(averageCost(5n, 0n, U)).toBe(0n);
  });

  it("expresses gains as a percentage of cost", () => {
    expect(gainBasisPoints(260_00n, 1_000_00n)).toBe(2600);
    expect(gainBasisPoints(-1n, 3n)).toBe(-3333);
    expect(gainBasisPoints(5n, 0n)).toBeNull();
    expect(formatGainPercent(2600)).toBe("+26.00%");
    expect(formatGainPercent(-5)).toBe("−0.05%");
    expect(formatGainPercent(0)).toBe("0.00%");
  });
});

const holding = (over: Partial<HoldingView>): HoldingView => ({
  id: ID,
  accountId: "inv",
  name: "Fund",
  assetClass: "mutual_fund",
  status: "active",
  unitsMicro: 10n * U,
  costPaise: 1_000_00n,
  firstBoughtOn: "2026-10-01",
  realizedPaise: 0n,
  incomePaise: 0n,
  valuationPaise: null,
  valuedOn: null,
  ...over,
});

describe("portfolio model (ADR 0009 §1)", () => {
  it("uses a valuation as market value only while units are held", () => {
    expect(marketValue(holding({}))).toEqual({ valuePaise: 1_000_00n, estimated: false });
    expect(marketValue(holding({ valuationPaise: 1_500_00n }))).toEqual({
      valuePaise: 1_500_00n,
      estimated: true,
    });
    expect(
      marketValue(holding({ unitsMicro: 0n, costPaise: 0n, valuationPaise: 9n })),
    ).toEqual({ valuePaise: 0n, estimated: false });
  });

  it("shows balances outside holdings, so holdings reconcile to the ledger", () => {
    const accounts = [
      {
        id: "inv",
        name: "Demat",
        type: "investment" as const,
        status: "active" as const,
        balancePaise: 1_700_00n,
      },
      {
        id: "bank",
        name: "Bank",
        type: "bank" as const,
        status: "active" as const,
        balancePaise: 9n,
      },
      {
        id: "old",
        name: "Old",
        type: "investment" as const,
        status: "archived" as const,
        balancePaise: 0n,
      },
    ];
    const holdings = [
      holding({ valuationPaise: 1_200_00n, realizedPaise: 50_00n, incomePaise: 10_00n }),
      holding({ id: ID2, costPaise: 500_00n }),
    ];
    const [demat, ...rest] = summarizeInvestmentAccounts(accounts, holdings);
    expect(rest).toHaveLength(0); // bank and the empty archived account are left out
    expect(demat).toMatchObject({ name: "Demat", unassignedPaise: 200_00n });
    expect(demat!.holdings).toHaveLength(2);

    expect(portfolioTotals([demat!])).toEqual({
      costPaise: 1_700_00n,
      marketPaise: 1_200_00n + 500_00n + 200_00n,
      unrealizedPaise: 200_00n,
      realizedPaise: 50_00n,
      incomePaise: 10_00n,
      anyValuation: true,
    });
  });
});

describe("holding form input", () => {
  const key = "33333333-3333-4333-8333-333333333333";

  it("validates new holdings", () => {
    expect(
      createHoldingSchema.safeParse({
        accountId: ID,
        name: " Nifty 50 ",
        assetClass: "etf",
        idempotencyKey: key,
      }).data,
    ).toMatchObject({ name: "Nifty 50" });
    const bad = createHoldingSchema.safeParse({
      accountId: "",
      name: "",
      assetClass: "crypto",
      idempotencyKey: key,
    });
    expect(bad.success).toBe(false);
    expect(bad.error!.issues.map((i) => i.path[0]).sort()).toEqual([
      "accountId",
      "assetClass",
      "name",
    ]);
  });

  it("parses buys with optional fees", () => {
    const base = {
      holdingId: ID,
      fromAccountId: ID2,
      units: "2.5",
      amount: "1,000",
      date: "2026-10-01",
      note: "",
      idempotencyKey: key,
    };
    expect(buySchema.parse({ ...base, fees: "" })).toMatchObject({
      units: 2_500_000n,
      amount: 1_000_00n,
      fees: 0n,
      note: null,
    });
    expect(buySchema.parse({ ...base, fees: "12.50" }).fees).toBe(12_50n);
    expect(buySchema.safeParse({ ...base, fees: "-1" }).success).toBe(false);
    expect(buySchema.safeParse({ ...base, fees: "", units: "0" }).success).toBe(false);
  });

  it("requires proceeds on a sale but allows zero", () => {
    const base = {
      holdingId: ID,
      toAccountId: ID2,
      units: "1",
      date: "2026-10-01",
      note: "",
      idempotencyKey: key,
    };
    expect(sellSchema.parse({ ...base, proceeds: "0" }).proceeds).toBe(0n);
    const empty = sellSchema.safeParse({ ...base, proceeds: " " });
    expect(empty.error!.issues[0]!.message).toBe("Enter the amount received.");
  });

  it("allows negative unit adjustments with a reason", () => {
    const base = { holdingId: ID, date: "2026-10-01", idempotencyKey: key };
    expect(
      adjustSchema.parse({ ...base, unitsChange: "-1.5", reason: "Correction" })
        .unitsChange,
    ).toBe(-1_500_000n);
    expect(
      adjustSchema.safeParse({ ...base, unitsChange: "1", reason: " " }).success,
    ).toBe(false);
  });

  it("takes a valuation as a total or a price", () => {
    const base = { holdingId: ID, date: "2026-10-01", idempotencyKey: key };
    expect(
      valuationSchema.parse({ ...base, mode: "price", value: "101.25" }),
    ).toMatchObject({ mode: "price", value: 101_25n });
    expect(
      valuationSchema.safeParse({ ...base, mode: "guess", value: "1" }).success,
    ).toBe(false);
    expect(valuationSchema.safeParse({ ...base, mode: "total", value: "" }).success).toBe(
      false,
    );
  });
});

describe("investment error messages", () => {
  it("are friendly and specific", () => {
    expect(friendlyWorkspaceError("that is more units than this holding has")).toBe(
      "That's more units than this holding has.",
    );
    expect(friendlyWorkspaceError("investment account must be one of: investment")).toBe(
      "Choose an investment account.",
    );
    expect(
      friendlyWorkspaceError("source account must be one of: bank, cash, other_asset"),
    ).toBe("Choose a bank or cash account.");
    expect(friendlyWorkspaceError("the valuation date is missing or in the future")).toBe(
      "Choose a date that isn't in the future.",
    );
  });
});
