import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { signedInE2EEnabled } from "./env";

/**
 * Phase 8 holdings and analytics against the dev project (ADR 0009), in a
 * fresh Duo so the amounts are exact: expense → holding → buy with fees →
 * sell at average cost → dividend → valuation → investments list →
 * analytics reconcile and export → dashboard → close. Desktop only. The Duo
 * is closed and its records kept, as history.
 */
test.skip(
  !signedInE2EEnabled,
  "Set E2E_SUPABASE_* and E2E_USER_* to run signed-in tests",
);
test.skip(({ isMobile }) => isMobile, "desktop only");
test.describe.configure({ mode: "serial" });

const suffix = `${Date.now() % 1_000_000}`;
const duoName = `E2E Invest ${suffix}`;
const bank = `Invest Bank ${suffix}`;
const demat = `Demat ${suffix}`;
let spaceUrl = "";
let holdingUrl = "";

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
const monthStartIso = `${parts.year}-${parts.month}-01`;

test("Personal investments and analytics pages are available", async ({ page }) => {
  await page.goto("/investments");
  await expect(
    page.getByRole("heading", { name: "Investments", level: 1 }),
  ).toBeVisible();
  await page.goto("/analytics");
  await expect(page.getByRole("heading", { name: "Analytics", level: 1 })).toBeVisible();
  await expect(page.getByText(/Matches your ledger/)).toBeVisible();
  await expect(
    page.getByRole("navigation").getByRole("link", { name: "Analytics" }).first(),
  ).toBeVisible();
});

test("set up a Duo with a bank account, a demat account and an expense", async ({
  page,
}) => {
  await page.goto("/duo");
  await page.getByLabel("Duo name").fill(duoName);
  await page.getByRole("button", { name: "Create Duo" }).click();
  await expect(page).toHaveURL(/\/spaces\/[0-9a-f-]{36}\?created=1$/);
  spaceUrl = page
    .url()
    .replace("?created=1", "")
    .replace(/^https?:\/\/[^/]+/, "");

  for (const [type, name, opening] of [
    ["bank", bank, "50000"],
    ["investment", demat, "0"],
  ] as const) {
    await page.goto(`${spaceUrl}/accounts/new`);
    await page.getByLabel("Account type").selectOption(type);
    await page.getByLabel("Name").fill(name);
    await page.getByLabel(/Opening balance/).fill(opening);
    await page.getByRole("button", { name: "Add account" }).click();
    await expect(page).toHaveURL(new RegExp(`${spaceUrl}/accounts$`));
  }

  await page.goto(`${spaceUrl}/transactions/new`);
  await page.getByText("Expense", { exact: true }).click();
  await page.getByLabel("Paid from").selectOption({ label: `${bank} (Bank account)` });
  await page.getByLabel("Amount (₹)").fill("1000");
  await page.getByRole("button", { name: "Save expense" }).click();
  await expect(page).toHaveURL(/\?saved=1$/);
});

test("create a holding, buy with fees, sell at average cost", async ({ page }) => {
  await page.goto(`${spaceUrl}/investments`);
  await page.getByRole("link", { name: "New holding" }).click();
  await page.getByLabel("Name").fill("Index fund");
  await page.getByLabel("Asset class").selectOption("mutual_fund");
  await page.getByLabel("Held in").selectOption({ label: demat });
  await page.getByRole("button", { name: "Create holding" }).click();
  await expect(page).toHaveURL(/\/investments\/[0-9a-f-]{36}\?created=1$/);
  holdingUrl = page
    .url()
    .replace("?created=1", "")
    .replace(/^https?:\/\/[^/]+/, "");

  const buy = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Record purchase" }) });
  await buy.getByLabel("Paid from").selectOption({ label: bank });
  await buy.getByLabel("Units").fill("10");
  await buy.getByLabel("Amount invested (₹)").fill("5000");
  await buy.getByLabel(/^Fees/).fill("20");
  await buy.getByRole("button", { name: "Record purchase" }).click();
  await expect(page).toHaveURL(/\?bought=1$/);
  await expect(page.getByText("Purchase recorded.")).toBeVisible();

  // Too many units is refused with a clear message.
  const sell = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Record sale" }) });
  await sell.getByLabel("Paid into").selectOption({ label: bank });
  await sell.getByLabel("Units sold").fill("11");
  await sell.getByLabel("Amount received (₹)").fill("1");
  await sell.getByRole("button", { name: "Record sale" }).click();
  await expect(sell.getByText("That's more units than this holding has.")).toBeVisible();

  // 4 of 10 units at ₹500 average cost → cost ₹2,000, gain ₹400.
  await sell.getByLabel("Units sold").fill("4");
  await sell.getByLabel("Amount received (₹)").fill("2400");
  await sell.getByRole("button", { name: "Record sale" }).click();
  await expect(page).toHaveURL(/\?sold=1$/);
  const summary = page.locator("dl").first();
  await expect(summary).toContainText("Units6");
  await expect(summary).toContainText("Cost₹3,000.00");
  await expect(summary).toContainText("Average cost per unit₹500.00");
  await expect(summary).toContainText("Realized gain+₹400.00");
});

test("record a dividend and a valuation", async ({ page }) => {
  await page.goto(holdingUrl);
  const income = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Record income" }) });
  await income.getByLabel("Type").selectOption("dividend");
  await income.getByLabel("Amount (₹)").fill("100");
  await income.getByLabel("Paid into").selectOption({ label: bank });
  await income.getByRole("button", { name: "Record income" }).click();
  await expect(page).toHaveURL(/\?income=1$/);

  // 6 units at ₹550 = ₹3,300: ₹300 over cost.
  const valuation = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Save valuation" }) });
  await valuation.getByLabel("Enter as").selectOption("price");
  await valuation.getByLabel("Price per unit (₹)").fill("550");
  await valuation.getByRole("button", { name: "Save valuation" }).click();
  await expect(page).toHaveURL(/\?valued=1$/);
  const summary = page.locator("dl").first();
  await expect(summary).toContainText("Unrealized gain+₹300.00 (+10.00%)");
  await expect(summary).toContainText("Dividends and interest₹100.00");
  await expect(page.getByRole("heading", { name: "Valuations" })).toBeVisible();

  await page.goto(`${spaceUrl}/investments`);
  const table = page.getByRole("table", { name: `Holdings in ${demat}` });
  await expect(table).toContainText("Index fund");
  await expect(table).toContainText("₹3,300.00");
  await expect(table).toContainText("+₹300.00 (+10.00%)");
  await expect(table).not.toContainText("Not in a holding");
});

test("analytics reconcile to the ledger and export", async ({ page }) => {
  await page.goto(`${spaceUrl}/analytics`);
  await expect(page.getByRole("heading", { name: "Analytics", level: 1 })).toBeVisible();
  await expect(page.getByText(/^Matches your ledger/)).toBeVisible();
  const totals = page.getByRole("region", { name: /\d{4}$/ }).first();
  // Income: the dividend. Expenses: ₹1,000 + ₹20 fees; the purchase isn't spending.
  await expect(totals).toContainText("Income₹100.00");
  await expect(totals).toContainText("₹1,020.00");
  await expect(totals).toContainText("−₹920.00");
  await expect(totals).toContainText("+₹400.00");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Export CSV" }).first().click(),
  ]);
  expect(download.suggestedFilename()).toMatch(
    new RegExp(`^flows-${monthStartIso}-to-\\d{4}-\\d{2}-\\d{2}\\.csv$`),
  );
  const text = await readFile((await download.path())!, "utf8");
  expect(text.startsWith("﻿Period starting,Group,Income (INR),")).toBe(true);
  expect(text).toContain(",Total,100.00,1020.00,-920.00,400.00");

  // A bad custom range falls back to this month with an explanation.
  await page.goto(`${spaceUrl}/analytics?range=custom&from=2026-05-09&to=2026-05-01`);
  await expect(
    page.getByText(/start date must be on or before the end date/),
  ).toBeVisible();
});

test("the dashboard shows net worth at market value; then close the space", async ({
  page,
}) => {
  await page.goto(spaceUrl);
  // Bank 50,000 − 1,000 − 5,020 + 2,400 + 100 = 46,480; demat at cost 3,000.
  await expect(page.getByText("₹49,480.00").first()).toBeVisible();
  await expect(page.getByText(/At market value:\s*₹49,780\.00/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Trends in Analytics" })).toBeVisible();

  await page.goto(`${spaceUrl}/settings`);
  await page.getByLabel("Type close to confirm").fill("close");
  await page.getByRole("button", { name: "Close this space" }).click();
  await expect(page).toHaveURL(/\?closed=1$/);
});
