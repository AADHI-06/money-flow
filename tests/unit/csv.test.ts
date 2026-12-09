import { describe, expect, it } from "vitest";

import { escapeCell, paiseToCsvNumber, toCsv } from "@/lib/csv/export";
import {
  checkFile,
  decodeCsv,
  fingerprintRows,
  readCsv,
  safeFileName,
} from "@/lib/csv/parse";
import {
  type ColumnMapping,
  mappingErrors,
  normaliseRows,
  parseStatementAmount,
  parseStatementDate,
  suggestMapping,
} from "@/lib/csv/statement";

const amount = (s: string) => {
  const r = parseStatementAmount(s);
  return r.ok ? r.paise : r.error;
};

describe("parseStatementAmount", () => {
  it.each([
    ["1,23,456.78", 12345678n],
    ["123,456.78", 12345678n],
    ["250", 25000n],
    ["0.5", 50n],
    ["-250.00", -25000n],
    ["250.00-", -25000n],
    ["(250.00)", -25000n],
    ["₹ 1,000", 100000n],
    ["Rs. 1,000.50", 100050n],
    ["INR 99", 9900n],
    ["-₹ 10", -1000n],
    ["500.00 Dr", -50000n],
    ["500.00 Cr", 50000n],
    ["500.00 DR.", -50000n],
    ["+42", 4200n],
    ["1.500", 150n],
  ])("%s → %s", (input, expected) => {
    expect(amount(input)).toBe(expected);
  });

  it("treats blanks as no amount", () => {
    expect(amount("")).toBeNull();
    expect(amount("  ")).toBeNull();
    expect(amount("-")).toBeNull();
  });

  it("refuses what it cannot read exactly", () => {
    expect(amount("12.345")).toMatch(/more than 2 decimal/);
    expect(amount("1e5")).toMatch(/could not be read/);
    expect(amount("=1+1")).toMatch(/could not be read/);
    expect(amount("12,34,5")).toMatch(/could not be read/);
    expect(amount("99999999999999999")).toMatch(/too large/);
  });
});

describe("parseStatementDate", () => {
  it("reads each format and never guesses", () => {
    expect(parseStatementDate("03/04/2026", "DD/MM/YYYY")).toBe("2026-04-03");
    expect(parseStatementDate("03/04/2026", "MM/DD/YYYY")).toBe("2026-03-04");
    expect(parseStatementDate("3-4-2026", "DD-MM-YYYY")).toBe("2026-04-03");
    expect(parseStatementDate("03.04.2026", "DD/MM/YYYY")).toBe("2026-04-03");
    expect(parseStatementDate("2026-04-03", "YYYY-MM-DD")).toBe("2026-04-03");
    expect(parseStatementDate("3 Apr 2026", "DD MMM YYYY")).toBe("2026-04-03");
    expect(parseStatementDate("03-Sept-2026", "DD MMM YYYY")).toBe("2026-09-03");
    expect(parseStatementDate("03/04/2026 10:15", "DD/MM/YYYY")).toBe("2026-04-03");
    expect(parseStatementDate("03/04/2026 10:15:00 PM", "DD/MM/YYYY")).toBe("2026-04-03");
  });

  it("refuses impossible or mismatched dates", () => {
    expect(parseStatementDate("31/02/2026", "DD/MM/YYYY")).toBeNull();
    expect(parseStatementDate("29/02/2025", "DD/MM/YYYY")).toBeNull();
    expect(parseStatementDate("29/02/2024", "DD/MM/YYYY")).toBe("2024-02-29");
    expect(parseStatementDate("13/13/2026", "DD/MM/YYYY")).toBeNull();
    expect(parseStatementDate("2026-04-03", "DD/MM/YYYY")).toBeNull();
    expect(parseStatementDate("03/04/26", "DD/MM/YYYY")).toBeNull();
    expect(parseStatementDate("3 Foo 2026", "DD MMM YYYY")).toBeNull();
    expect(parseStatementDate("", "DD/MM/YYYY")).toBeNull();
  });
});

const base: ColumnMapping = {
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
};

describe("normaliseRows", () => {
  it("signed amounts, with errors per row", () => {
    const rows = normaliseRows(
      [
        ["Date", "Narration", "Amount"],
        ["01/04/2026", "Coffee", "-120.00"],
        ["02/04/2026", "  Salary\tApril  ", "50,000.00"],
        ["31/02/2026", "Bad date", "-1"],
        ["03/04/2026", "Zero", "0"],
        ["04/04/2026", "Short row"],
      ],
      base,
    );
    expect(rows).toHaveLength(5);
    expect(rows[0]).toEqual({
      row_no: 1,
      date: "2026-04-01",
      amount_paise: "-12000",
      description: "Coffee",
      category: null,
      errors: [],
    });
    expect(rows[1]!.description).toBe("Salary April");
    expect(rows[1]!.amount_paise).toBe("5000000");
    expect(rows[2]!.errors).toEqual(["the date does not match DD/MM/YYYY"]);
    expect(rows[2]!.date).toBeNull();
    expect(rows[3]!.errors).toEqual(["the amount is zero"]);
    expect(rows[4]!.errors).toEqual(["the amount is missing"]);
  });

  it("card statements where purchases are positive", () => {
    const [row] = normaliseRows([["01/04/2026", "Shop", "500"]], {
      ...base,
      hasHeader: false,
      outIs: "positive",
    });
    expect(row!.amount_paise).toBe("-50000");
  });

  it("separate money out and money in columns", () => {
    const mapping: ColumnMapping = {
      ...base,
      amountMode: "split",
      amount: null,
      debit: 2,
      credit: 3,
    };
    const rows = normaliseRows(
      [
        ["Date", "Details", "Withdrawal", "Deposit"],
        ["01/04/2026", "ATM", "2,000.00", ""],
        ["01/04/2026", "Refund", "", "150.00"],
        ["01/04/2026", "Both", "1", "1"],
        ["01/04/2026", "Neither", "", ""],
        ["01/04/2026", "Odd sign", "-10", ""],
      ],
      mapping,
    );
    expect(rows.map((r) => r.amount_paise)).toEqual([
      "-200000",
      "15000",
      null,
      null,
      "-1000",
    ]);
    expect(rows[2]!.errors).toEqual(["both money out and money in are filled"]);
    expect(rows[3]!.errors).toEqual(["the amount is missing"]);
  });
});

describe("suggestMapping and mappingErrors", () => {
  it("suggests columns from common bank headers", () => {
    expect(
      suggestMapping([
        "Txn Date",
        "Narration",
        "Withdrawal Amt.",
        "Deposit Amt.",
        "Balance",
      ]),
    ).toMatchObject({
      date: 0,
      description: 1,
      amountMode: "split",
      debit: 2,
      credit: 3,
    });
    expect(suggestMapping(["Date", "Description", "Amount", "Category"])).toMatchObject({
      date: 0,
      description: 1,
      amountMode: "signed",
      amount: 2,
      category: 3,
    });
  });

  it("needs distinct columns that exist", () => {
    expect(mappingErrors(base, 3)).toEqual({});
    expect(mappingErrors({ ...base, description: 2 }, 3)).toEqual({
      description: "Each column can only be used once.",
    });
    expect(mappingErrors({ ...base, amount: 7 }, 3)).toEqual({
      amount: "Choose a column from the file.",
    });
    expect(mappingErrors({ ...base, amount: null }, 3).amount).toMatch(/amount column/);
    expect(
      mappingErrors(
        { ...base, amountMode: "split", amount: null, debit: 2, credit: null },
        3,
      ),
    ).toEqual({ credit: "Choose the money in column." });
  });
});

describe("reading files", () => {
  it("checks name, type and size", () => {
    expect(checkFile({ name: "a.csv", size: 10, type: "text/csv" })).toBeNull();
    expect(checkFile({ name: "a.xlsx", size: 10, type: "" })).toMatch(/\.csv/);
    expect(checkFile({ name: "a.csv", size: 10, type: "image/png" })).toMatch(
      /doesn't look/,
    );
    expect(checkFile({ name: "a.csv", size: 0, type: "text/csv" })).toMatch(/empty/);
    expect(checkFile({ name: "a.csv", size: 2 * 1024 * 1024, type: "text/csv" })).toMatch(
      /1 MB/,
    );
  });

  it("decodes UTF-8 with a BOM and refuses binary or other encodings", () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("a,₹")]);
    expect(decodeCsv(bom)).toEqual({ ok: true, text: "a,₹" });
    expect(decodeCsv(new Uint8Array([0x61, 0xff, 0x62])).ok).toBe(false);
    expect(decodeCsv(new Uint8Array([0x61, 0x00, 0x62])).ok).toBe(false);
  });

  it("parses quoting, embedded newlines and other delimiters", () => {
    const r = readCsv(
      'Date,Desc,Amount\r\n01/04/2026,"Lunch, ""team""\nnote",-1\r\n\r\n',
    );
    expect(r).toEqual({
      ok: true,
      columnCount: 3,
      rows: [
        ["Date", "Desc", "Amount"],
        ["01/04/2026", 'Lunch, "team"\nnote', "-1"],
      ],
    });
    const semi = readCsv("Date;Amount\n01/04/2026;-1,50");
    expect(semi.ok && semi.rows[1]).toEqual(["01/04/2026", "-1,50"]);
  });

  it("never evaluates cells and enforces limits", () => {
    const r = readCsv("=cmd|' /C calc'!A0,@SUM(1)\n");
    expect(r.ok && r.rows[0]).toEqual(["=cmd|' /C calc'!A0", "@SUM(1)"]);
    const many = Array.from({ length: 2002 }, () => "a,b").join("\n");
    expect(readCsv(many)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/more than 2000 rows/),
    });
    expect(readCsv(Array.from({ length: 51 }, () => "x").join(","))).toMatchObject({
      ok: false,
    });
    expect(readCsv("")).toMatchObject({ ok: false });
  });

  it("fingerprints rows and cleans file names", () => {
    const rows = normaliseRows([["01/04/2026", "A", "-1"]], {
      ...base,
      hasHeader: false,
    });
    expect(fingerprintRows(rows)).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprintRows(rows)).toBe(fingerprintRows(rows));
    expect(fingerprintRows(rows)).not.toBe(
      fingerprintRows(
        normaliseRows([["01/04/2026", "A", "-2"]], { ...base, hasHeader: false }),
      ),
    );
    expect(safeFileName("C:\\fakepath\\hdfc\u0007.csv")).toBe("hdfc.csv");
    expect(safeFileName("")).toBe("statement.csv");
  });
});

describe("CSV export", () => {
  it("escapes formulas and quotes", () => {
    expect(escapeCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(escapeCell("+91 phone")).toBe("'+91 phone");
    expect(escapeCell("-minus")).toBe("'-minus");
    expect(escapeCell("@user")).toBe("'@user");
    expect(escapeCell("\tTab")).toBe("'\tTab");
    expect(escapeCell("Plain")).toBe("Plain");
    expect(escapeCell("a,b")).toBe('"a,b"');
    expect(escapeCell(null)).toBe("");
    expect(escapeCell({ number: "-12.50" })).toBe("-12.50");
    expect(() => escapeCell({ number: "=1" })).toThrow();
  });

  it("writes rows with a BOM and CRLF", () => {
    expect(
      toCsv([
        ["a", { number: "1.00" }],
        ["b", null],
      ]),
    ).toBe("\ufeffa,1.00\r\nb,\r\n");
  });

  it("formats paise as plain rupees", () => {
    expect(paiseToCsvNumber(-12345n)).toBe("-123.45");
    expect(paiseToCsvNumber(5n)).toBe("0.05");
    expect(paiseToCsvNumber(100000000n)).toBe("1000000.00");
  });
});
