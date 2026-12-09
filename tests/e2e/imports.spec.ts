import { readFile } from "node:fs/promises";

import { expect, type Page, test } from "@playwright/test";

import { signedInE2EEnabled } from "./env";

/**
 * Phase 7 CSV import and export against the dev project (ADR 0008), in a
 * fresh Duo so the amounts are exact: existing expense → import a statement
 * (duplicate, invalid row, income, transfer, formula text) → balances →
 * re-import warns → export escapes formulas → undo the import → close.
 * Desktop only. The Duo is closed and its records kept, as history.
 */
test.skip(
  !signedInE2EEnabled,
  "Set E2E_SUPABASE_* and E2E_USER_* to run signed-in tests",
);
test.skip(({ isMobile }) => isMobile, "desktop only");
test.describe.configure({ mode: "serial" });

const suffix = `${Date.now() % 1_000_000}`;
const duoName = `E2E Import ${suffix}`;
const bank = `Import Bank ${suffix}`;
const savings = `Import Savings ${suffix}`;
let spaceUrl = "";
let importUrl = "";

const parts = Object.fromEntries(
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .formatToParts(new Date())
    .map((p) => [p.type, p.value]),
);
const todayDmy = `${parts.day}/${parts.month}/${parts.year}`;
const todayIso = `${parts.year}-${parts.month}-${parts.day}`;

const statement = [
  "Date,Narration,Withdrawal,Deposit",
  `${todayDmy},Corner shop,250.00,`,
  `${todayDmy},Salary,,"5,000.00"`,
  `${todayDmy},Move to savings,"1,000.00",`,
  "31/02/2026,Impossible day,10.00,",
  `${todayDmy},"=HYPERLINK(""x"")",99.00,`,
].join("\r\n");

const csvFile = {
  name: `statement-${suffix}.csv`,
  mimeType: "text/csv",
  buffer: Buffer.from(statement, "utf8"),
};

async function balanceOf(page: Page, name: string) {
  await page.goto(`${spaceUrl}/accounts`);
  return page.getByRole("listitem").filter({ hasText: name }).first();
}

async function uploadAndMap(page: Page) {
  await page.goto(`${spaceUrl}/imports`);
  await page.getByRole("link", { name: "Import a statement" }).click();
  await page
    .getByLabel("Account", { exact: true })
    .selectOption({ label: `${bank} (Bank account)` });
  await page.getByLabel("CSV file").setInputFiles(csvFile);
  await page.getByRole("button", { name: "Next: match columns" }).click();
  // Columns are suggested from the header names.
  await expect(page.getByLabel("Amounts")).toHaveValue("split");
  await expect(page.getByLabel(/^Money out column/)).toHaveValue("2");
  await expect(page.getByLabel(/^Money in column/)).toHaveValue("3");
  await expect(page.getByLabel(/^Description column/)).toHaveValue("1");
  await expect(page.getByText("5 rows to read.")).toBeVisible();
  await page.getByRole("button", { name: "Continue to review" }).click();
  await expect(page).toHaveURL(/\/imports\/[0-9a-f-]{36}$/);
}

test("Personal imports page is available", async ({ page }) => {
  await page.goto("/imports");
  await expect(page.getByRole("heading", { name: "Imports", level: 1 })).toBeVisible();
  await expect(
    page.getByRole("navigation").getByRole("link", { name: "Imports" }).first(),
  ).toBeVisible();
});

test("set up a Duo with an existing expense", async ({ page }) => {
  await page.goto("/duo");
  await page.getByLabel("Duo name").fill(duoName);
  await page.getByRole("button", { name: "Create Duo" }).click();
  await expect(page).toHaveURL(/\/spaces\/[0-9a-f-]{36}\?created=1$/);
  spaceUrl = page
    .url()
    .replace("?created=1", "")
    .replace(/^https?:\/\/[^/]+/, "");

  for (const [name, opening] of [
    [bank, "10000"],
    [savings, "0"],
  ] as const) {
    await page.goto(`${spaceUrl}/accounts/new`);
    await page.getByLabel("Account type").selectOption("bank");
    await page.getByLabel("Name").fill(name);
    await page.getByLabel(/Opening balance/).fill(opening);
    await page.getByRole("button", { name: "Add account" }).click();
    await expect(page).toHaveURL(new RegExp(`${spaceUrl}/accounts$`));
  }

  await page.goto(`${spaceUrl}/transactions/new`);
  await page.getByText("Expense", { exact: true }).click();
  await page.getByLabel("Paid from").selectOption({ label: `${bank} (Bank account)` });
  await page.getByLabel("Amount (₹)").fill("250");
  await page.getByRole("button", { name: "Save expense" }).click();
  await expect(page).toHaveURL(/\?saved=1$/);
});

test("import a statement: review, then commit all at once", async ({ page }) => {
  await uploadAndMap(page);
  importUrl = page.url().replace(/^https?:\/\/[^/]+/, "");

  const rows = page.getByRole("list", { name: "Rows in the file" });
  await expect(rows.getByRole("listitem").nth(0)).toContainText("Possible duplicate");
  await expect(page.getByLabel("Row 1: import as")).toHaveValue("skip");
  await expect(rows.getByRole("listitem").nth(3)).toContainText(
    "Rejected: the date does not match DD/MM/YYYY",
  );
  await expect(page.getByLabel("Row 2: import as")).toHaveValue("income");

  // A transfer needs the other account; the database refuses it without one.
  await page.getByLabel("Row 3: import as").selectOption("transfer");
  await page.getByRole("button", { name: "Import 3 transactions" }).click();
  await expect(
    page.getByText("Row 3: Choose the other account for this transfer."),
  ).toBeVisible();
  await page.getByLabel("Row 3: to account").selectOption({ label: savings });
  await page.screenshot({ path: test.info().outputPath("review.png"), fullPage: true });
  await page.getByRole("button", { name: "Import 3 transactions" }).click();

  await expect(page).toHaveURL(/\?imported=1$/);
  await expect(page.getByText("Imported 3 transactions.")).toBeVisible();
  await expect(
    page.getByText("3 imported · 1 skipped · 1 rejected").first(),
  ).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("summary.png"), fullPage: true });

  // 10,000 − 250 (typed) + 5,000 − 1,000 (to savings) − 99 = 13,651.
  await expect(await balanceOf(page, bank)).toContainText("₹13,651.00");
  await expect(await balanceOf(page, savings)).toContainText("₹1,000.00");
});

test("importing the same file again warns and starts every row as Skip", async ({
  page,
}) => {
  await uploadAndMap(page);
  await expect(page.getByText(/This file looks like one you imported/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Import 0 transactions" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Cancel this import" }).click();
  await expect(page).toHaveURL(/\/imports\?cancelled=1$/);
  await expect(page.getByText("Import cancelled. Nothing was recorded.")).toBeVisible();
});

test("export escapes formulas and keeps amounts as numbers", async ({ page }) => {
  await page.goto(`${spaceUrl}/transactions`);
  await page.getByText("Export to CSV").click();
  const exportForm = page.getByRole("form", { name: "Export transactions" });
  await exportForm.getByLabel("From").fill(todayIso);
  await exportForm.getByLabel("To").fill(todayIso);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    exportForm.getByRole("button", { name: "Export CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(
    `transactions-${todayIso}-to-${todayIso}.csv`,
  );
  const text = await readFile((await download.path())!, "utf8");
  expect(text.startsWith("﻿Date,Type,Description,")).toBe(true);
  expect(text).toContain(`"'=HYPERLINK(""x"")"`);
  expect(text).toContain(",-99.00,");
  expect(text).toContain(",5000.00,");
  expect(text).not.toMatch(/^[=+@]/m);
});

test("undo the whole import, then close the space", async ({ page }) => {
  await page.goto(importUrl);
  await page.getByLabel("Reason").fill("Wrong file");
  await page.getByRole("button", { name: "Undo this import" }).click();
  await expect(page).toHaveURL(/\?reversed=1$/);
  await expect(page.getByText(/Import undone/)).toBeVisible();
  await expect(await balanceOf(page, bank)).toContainText("₹9,750.00");
  await expect(await balanceOf(page, savings)).toContainText("₹0.00");

  await page.goto(`${spaceUrl}/settings`);
  await page.getByLabel("Type close to confirm").fill("close");
  await page.getByRole("button", { name: "Close this space" }).click();
  await expect(page).toHaveURL(/\?closed=1$/);
});
