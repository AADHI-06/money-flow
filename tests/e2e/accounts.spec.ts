import { expect, test } from "@playwright/test";

import { signedInE2EEnabled } from "./env";

/**
 * Accounts flow against the dev project, using the shared signed-in session.
 * Creates uniquely named accounts and archives them at the end so the test
 * user's active list stays tidy. Runs on desktop only to limit data creation.
 */
test.skip(
  !signedInE2EEnabled,
  "Set E2E_SUPABASE_* and E2E_USER_* to run signed-in tests",
);
test.skip(({ isMobile }) => isMobile, "desktop only");
test.describe.configure({ mode: "serial" });

const suffix = `${Date.now() % 1_000_000}`;
const bankName = `E2E Bank ${suffix}`;
const cardName = `E2E Card ${suffix}`;

test("create a bank account with an opening balance", async ({ page }) => {
  await page.goto("/accounts/new");
  await page.getByLabel("Account type").selectOption("bank");
  await page.getByLabel("Name").fill(bankName);
  await page.getByLabel("Opening balance (₹)").fill("1,234.56");
  await page.getByRole("button", { name: "Add account" }).click();

  await expect(page).toHaveURL(/\/accounts$/);
  const row = page.getByRole("listitem").filter({ hasText: bankName });
  await expect(row).toContainText("₹1,234.56");
  await expect(row).toContainText("Balance");
});

test("rejects amounts that cannot be represented in paise", async ({ page }) => {
  await page.goto("/accounts/new");
  await page.getByLabel("Name").fill(`Invalid ${suffix}`);
  await page.getByLabel("Opening balance (₹)").fill("10.555");
  await page.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByText("Use at most 2 decimal places.")).toBeVisible();
  await expect(page.getByLabel("Name")).toHaveValue(`Invalid ${suffix}`);
});

test("a credit card shows the amount owed, separate from money", async ({ page }) => {
  await page.goto("/accounts/new");
  await page.getByLabel("Account type").selectOption("credit_card");
  await page.getByLabel("Name").fill(cardName);
  await page.getByLabel("Amount owed today (₹)").fill("500");
  await page.getByLabel("Credit limit (₹, optional)").fill("50000");
  await page.getByRole("button", { name: "Add account" }).click();

  await expect(page).toHaveURL(/\/accounts$/);
  const credit = page.getByRole("region", { name: "Credit and loans" });
  const row = credit.getByRole("listitem").filter({ hasText: cardName });
  await expect(row).toContainText("₹500.00");
  await expect(row).toContainText("Owed");
  await expect(row).toContainText("not counted as money");
});

test("link a UPI method to the bank account; it has no balance of its own", async ({
  page,
}) => {
  await page.goto("/accounts");
  const row = page.getByRole("listitem").filter({ hasText: bankName });
  await row.getByRole("link", { name: "Link UPI or debit card" }).click();

  await expect(page.getByLabel("Bank account")).toHaveValue(/[0-9a-f-]{36}/);
  await page.getByLabel("Label").fill(`GPay ${suffix}`);
  await page.getByRole("button", { name: "Link payment method" }).click();

  await expect(page).toHaveURL(/\/accounts$/);
  const updated = page.getByRole("listitem").filter({ hasText: bankName });
  await expect(updated).toContainText(`UPI: GPay ${suffix}`);
  await expect(updated).toContainText("₹1,234.56");
});

test("dashboards show ledger-derived metrics", async ({ page }) => {
  await page.goto("/personal");
  const metrics = page.getByRole("region", { name: "Key metrics" });
  await expect(metrics).toContainText("Available balance");
  await expect(metrics).toContainText("Net worth");
  await expect(metrics).toContainText("₹");
});

test("archive keeps history and moves the account out of the active list", async ({
  page,
}) => {
  await page.goto("/accounts");
  for (const name of [bankName, cardName]) {
    const row = page.getByRole("listitem").filter({ hasText: name }).first();
    await row.getByRole("button", { name: `Archive ${name}` }).click();
    await row.getByRole("button", { name: "Archive account" }).click();
    await expect(
      page.locator("section").getByRole("listitem").filter({ hasText: name }),
    ).toHaveCount(0);
  }
  await page.getByText(/Archived accounts/).click();
  await expect(page.getByText(bankName)).toBeVisible();
});
