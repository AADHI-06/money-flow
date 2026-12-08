import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  amountSign,
  canRefund,
  canReverse,
  ENTRY_ACCOUNTS,
  EVENT_EFFECT,
  EVENT_TYPES,
} from "@/modules/transactions/model";
import {
  escapeLike,
  parseTransactionFilters,
  transactionEntrySchema,
} from "@/modules/transactions/schemas";

const id = () => randomUUID();
const base = { date: "2026-01-15", description: "", idempotencyKey: id() };

describe("transaction entry schema", () => {
  it("parses an expense into exact paise with optional category and instrument", () => {
    const r = transactionEntrySchema.parse({
      ...base,
      type: "expense",
      accountId: id(),
      amount: "1,249.99",
      categoryId: "",
      instrumentId: "",
    });
    expect(r).toMatchObject({
      amount: 124999n,
      categoryId: null,
      instrumentId: null,
      description: null,
    });
  });

  it("rejects a transfer to the same account", () => {
    const a = id();
    const r = transactionEntrySchema.safeParse({
      ...base,
      type: "transfer",
      accountId: a,
      toAccountId: a,
      amount: "10",
    });
    expect(r.success).toBe(false);
  });

  it("requires something to be paid in a loan repayment, but allows zero components", () => {
    const fields = {
      ...base,
      type: "loan_repayment",
      accountId: id(),
      toAccountId: id(),
    };
    expect(
      transactionEntrySchema.safeParse({
        ...fields,
        principal: "",
        interest: "0",
        fees: "",
      }).success,
    ).toBe(false);
    const ok = transactionEntrySchema.parse({
      ...fields,
      principal: "1000",
      interest: "50.5",
      fees: "",
    });
    expect(ok).toMatchObject({ principal: 100000n, interest: 5050n, fees: 0n });
  });

  it("allows zero proceeds on an investment sale (total loss) but needs a cost basis", () => {
    const fields = {
      ...base,
      type: "investment_sale",
      accountId: id(),
      toAccountId: id(),
    };
    expect(
      transactionEntrySchema.safeParse({ ...fields, proceeds: "", costBasis: "100" })
        .success,
    ).toBe(true);
    expect(
      transactionEntrySchema.safeParse({ ...fields, proceeds: "5", costBasis: "" })
        .success,
    ).toBe(false);
  });

  it("rejects fractional paise, unknown types and invalid dates", () => {
    expect(
      transactionEntrySchema.safeParse({
        ...base,
        type: "income",
        accountId: id(),
        amount: "1.005",
        categoryId: "",
      }).success,
    ).toBe(false);
    expect(
      transactionEntrySchema.safeParse({
        ...base,
        type: "gift",
        accountId: id(),
        amount: "1",
      }).success,
    ).toBe(false);
    expect(
      transactionEntrySchema.safeParse({
        ...base,
        date: "2026-02-30",
        type: "income",
        accountId: id(),
        amount: "1",
        categoryId: "",
      }).success,
    ).toBe(false);
  });
});

describe("filters", () => {
  it("keeps valid filters and silently drops invalid ones", () => {
    const account = id();
    expect(
      parseTransactionFilters({
        q: "  rent ",
        type: "expense",
        account,
        category: "not-a-uuid",
        from: "2026-13-01",
        page: ["2", "3"],
      }),
    ).toEqual({
      q: "rent",
      type: "expense",
      account,
      category: undefined,
      from: undefined,
      to: undefined,
      page: 2,
    });
  });

  it("escapes LIKE wildcards in search text", () => {
    expect(escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\");
  });
});

describe("event model", () => {
  it("classifies every event type", () => {
    for (const t of EVENT_TYPES) expect(EVENT_EFFECT[t]).toBeDefined();
  });

  it("never treats transfers, card payments, loans or investments as income or expense", () => {
    for (const t of [
      "transfer",
      "credit_card_payment",
      "loan_disbursement",
      "loan_repayment",
      "investment_purchase",
      "investment_sale",
    ] as const) {
      expect(EVENT_EFFECT[t]).toBe("movement");
      expect(amountSign(t)).toBe("");
    }
  });

  it("uses explicit signs for income, refunds and expenses", () => {
    expect(amountSign("income")).toBe("+");
    expect(amountSign("refund")).toBe("+");
    expect(amountSign("expense")).toBe("−");
    expect(amountSign("credit_card_purchase")).toBe("−");
  });

  it("allows refunds only on posted expenses and reversal only without active refunds", () => {
    expect(canRefund("expense", "posted")).toBe(true);
    expect(canRefund("income", "posted")).toBe(false);
    expect(canRefund("expense", "reversed")).toBe(false);
    expect(canReverse("expense", "posted", true)).toBe(false);
    expect(canReverse("reversal", "posted", false)).toBe(false);
    expect(canReverse("income", "posted", false)).toBe(true);
  });

  it("expense can be paid by credit card; income cannot go into one", () => {
    expect(ENTRY_ACCOUNTS.expense.from.types).toContain("credit_card");
    expect(ENTRY_ACCOUNTS.income.from.types).not.toContain("credit_card");
  });
});
