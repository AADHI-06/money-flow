import { describe, expect, it } from "vitest";

import {
  formatPaise,
  MAX_AMOUNT_PAISE,
  paiseFromDb,
  paiseToRpc,
  paiseToRupeeString,
  parseRupees,
  sumPaise,
} from "@/lib/money/paise";

describe("parseRupees", () => {
  it.each([
    ["250", 25000n],
    ["0.5", 50n],
    ["0.05", 5n],
    ["1,250.50", 125050n],
    ["1,23,456.78", 12345678n],
    ["₹ 99.99", 9999n],
    ["  10  ", 1000n],
  ])("parses %j exactly", (input, expected) => {
    expect(parseRupees(input)).toEqual({ ok: true, paise: expected });
  });

  it("is exact where floating point is not (0.1 + 0.2)", () => {
    const a = parseRupees("0.1");
    const b = parseRupees("0.2");
    expect(a.ok && b.ok && a.paise + b.paise).toBe(30n);
  });

  it.each([
    ["", "Enter an amount."],
    ["abc", "Enter a valid amount, like 1,250.50."],
    ["1.234", "Use at most 2 decimal places."],
    ["1e5", "Enter a valid amount, like 1,250.50."],
    ["-5", "Enter a positive amount."],
    ["0", "Enter an amount greater than zero."],
    ["1,2,3", "Enter a valid amount, like 1,250.50."],
  ])("rejects %j", (input, error) => {
    expect(parseRupees(input)).toEqual({ ok: false, error });
  });

  it("allows zero and negatives only when asked", () => {
    expect(parseRupees("0", { allowZero: true })).toEqual({ ok: true, paise: 0n });
    expect(parseRupees("-12.5", { allowNegative: true })).toEqual({
      ok: true,
      paise: -1250n,
    });
  });

  it("rejects amounts above the maximum", () => {
    expect(parseRupees("10000000000001")).toEqual({
      ok: false,
      error: "Amount is too large.",
    });
    expect(parseRupees("10000000000000")).toEqual({ ok: true, paise: MAX_AMOUNT_PAISE });
  });
});

describe("formatPaise", () => {
  it.each([
    [0n, "₹0.00"],
    [5n, "₹0.05"],
    [12345678n, "₹1,23,456.78"],
    [100000000000n, "₹1,00,00,00,000.00"],
    [-250050n, "−₹2,500.50"],
  ])("formats %s as %s", (paise, expected) => {
    expect(formatPaise(paise)).toBe(expected);
  });

  it("supports explicit signs and no symbol", () => {
    expect(formatPaise(100n, { signDisplay: "always" })).toBe("+₹1.00");
    expect(formatPaise(123456n, { symbol: false })).toBe("1,234.56");
  });

  it("round-trips through the form string", () => {
    expect(paiseToRupeeString(125050n)).toBe("1250.50");
    expect(paiseToRupeeString(-5n)).toBe("-0.05");
    const parsed = parseRupees(paiseToRupeeString(987654321n));
    expect(parsed).toEqual({ ok: true, paise: 987654321n });
  });
});

describe("database boundary", () => {
  it("parses integer strings and safe integers", () => {
    expect(paiseFromDb("123456789012345678")).toBe(123456789012345678n);
    expect(paiseFromDb(-42)).toBe(-42n);
    expect(paiseFromDb(null)).toBe(0n);
  });

  it("refuses values that could have lost precision", () => {
    expect(() => paiseFromDb(2 ** 60)).toThrow(/Unsafe/);
    expect(() => paiseFromDb(1.5)).toThrow(/Unsafe/);
    expect(() => paiseFromDb("12.50")).toThrow(/Invalid/);
  });

  it("converts to RPC numbers only within the exact range", () => {
    expect(paiseToRpc(MAX_AMOUNT_PAISE)).toBe(1_000_000_000_000_000);
    expect(() => paiseToRpc(2n ** 60n)).toThrow(/exact integer range/);
  });

  it("sums without floating point", () => {
    expect(sumPaise([10n, 20n, -5n])).toBe(25n);
  });
});
