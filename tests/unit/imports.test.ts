import { describe, expect, it } from "vitest";

import { choicesFor } from "@/components/imports/import-review";
import { friendlyImportError } from "@/modules/imports/errors";
import { exportAmount } from "@/modules/imports/export";
import { readMapping, readReviewChanges } from "@/modules/imports/schemas";

const form = (entries: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
};

describe("readMapping", () => {
  it("reads column indexes and blanks", () => {
    const r = readMapping(
      form({
        hasHeader: "on",
        dateFormat: "DD/MM/YYYY",
        date: "0",
        amountMode: "signed",
        amount: "2",
        outIs: "negative",
        debit: "",
        credit: "",
        description: "1",
        category: "",
      }),
    );
    expect(r).toEqual({
      ok: true,
      mapping: {
        hasHeader: true,
        dateFormat: "DD/MM/YYYY",
        date: 0,
        amountMode: "signed",
        amount: 2,
        outIs: "negative",
        debit: null,
        credit: null,
        description: 1,
        category: null,
      },
    });
  });

  it("refuses unknown formats and missing date columns", () => {
    const r = readMapping(form({ dateFormat: "YY", date: "", amountMode: "signed" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.date).toMatch(/date column/);
  });
});

describe("readReviewChanges", () => {
  const rows = [
    { rowNo: 1, kind: "expense" as const, status: "ready" },
    { rowNo: 2, kind: "income" as const, status: "duplicate" },
    { rowNo: 3, kind: "skip" as const, status: "invalid" },
    { rowNo: 4, kind: "expense" as const, status: "ready" },
  ];
  const cat = "11111111-1111-4111-8111-111111111111";
  const acct = "22222222-2222-4222-8222-222222222222";

  it("turns choices into changes; skip keeps the kind and category", () => {
    const r = readReviewChanges(
      form({
        row_1_choice: "expense",
        row_1_category: cat,
        row_1_counter: "",
        row_2_choice: "skip",
        row_2_category: cat,
        row_2_counter: "",
        row_4_choice: "transfer",
        row_4_category: cat,
        row_4_counter: acct,
      }),
      rows,
    );
    expect(r).toEqual({
      ok: true,
      changes: [
        {
          row_no: 1,
          kind: "expense",
          include: true,
          category_id: cat,
          counter_account_id: null,
        },
        {
          row_no: 2,
          kind: "income",
          include: false,
          category_id: cat,
          counter_account_id: null,
        },
        {
          row_no: 4,
          kind: "transfer",
          include: true,
          category_id: null,
          counter_account_id: acct,
        },
      ],
    });
  });

  it("refuses tampered values", () => {
    expect(
      readReviewChanges(
        form({ row_1_choice: "refund", row_2_choice: "skip", row_4_choice: "skip" }),
        rows,
      ),
    ).toMatchObject({ ok: false, error: "Row 1: choose a valid option." });
    expect(
      readReviewChanges(
        form({
          row_1_choice: "expense",
          row_1_category: "x';--",
          row_2_choice: "skip",
          row_4_choice: "skip",
        }),
        rows,
      ).ok,
    ).toBe(false);
  });
});

describe("choicesFor", () => {
  it("offers what the database allows", () => {
    expect(choicesFor(-1n, false)).toEqual(["expense", "transfer", "skip"]);
    expect(choicesFor(1n, false)).toEqual(["income", "transfer", "skip"]);
    expect(choicesFor(-1n, true)).toEqual(["expense", "skip"]);
    expect(choicesFor(1n, true)).toEqual(["transfer", "skip"]);
  });
});

describe("friendlyImportError", () => {
  it("shows known messages and hides the rest", () => {
    expect(friendlyImportError("row 4: choose the other account for this transfer")).toBe(
      "Row 4: Choose the other account for this transfer.",
    );
    expect(friendlyImportError("row 2: line 1: account not found or archived")).toBe(
      "Row 2: Line 1: account not found or archived.",
    );
    expect(friendlyImportError('row 9: duplicate key value violates "secret_idx"')).toBe(
      "Row 9 couldn't be imported. Check it and try again.",
    );
    expect(friendlyImportError("not authorized for this workspace")).toMatch(
      /owners and admins/,
    );
    expect(friendlyImportError("some internal failure")).toBeNull();
  });
});

describe("exportAmount", () => {
  const line = (nominal: string | null, side: "debit" | "credit", amount: string) => ({
    nominal,
    side,
    amount_paise: amount,
  });
  it("signs income and expense from the workspace's point of view", () => {
    expect(
      exportAmount([line("expense", "debit", "500"), line(null, "credit", "500")], 500n),
    ).toBe(-500n);
    expect(
      exportAmount([line(null, "debit", "900"), line("income", "credit", "900")], 900n),
    ).toBe(900n);
    // A refund or an expense reversal brings money back.
    expect(
      exportAmount([line(null, "debit", "100"), line("expense", "credit", "100")], 100n),
    ).toBe(100n);
    // Transfers have no income or expense line: total, positive.
    expect(
      exportAmount([line(null, "debit", "700"), line(null, "credit", "700")], 700n),
    ).toBe(700n);
  });
});
