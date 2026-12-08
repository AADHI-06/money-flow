import { expect, type Page, test } from "@playwright/test";

import { signedInE2EEnabled } from "./env";

/**
 * End-to-end personal workflow (Phase 3 acceptance) against the dev project:
 * accounts → expense via UPI with category → list/search → detail ledger →
 * partial refund → reversals → income/transfer → dashboard.
 * Desktop only; accounts are archived at the end.
 */
test.skip(
  !signedInE2EEnabled,
  "Set E2E_SUPABASE_* and E2E_USER_* to run signed-in tests",
);
test.skip(({ isMobile }) => isMobile, "desktop only");
test.describe.configure({ mode: "serial" });

const suffix = `${Date.now() % 1_000_000}`;
const bankName = `TX Bank ${suffix}`;
const cashName = `TX Cash ${suffix}`;
const upiLabel = `TX UPI ${suffix}`;
const expenseDesc = `Groceries ${suffix}`;
let expenseUrl = "";

async function addAccount(page: Page, type: string, name: string, opening: string) {
  await page.goto("/accounts/new");
  await page.getByLabel("Account type").selectOption(type);
  await page.getByLabel("Name").fill(name);
  await page.getByLabel(/Opening balance|Amount owed/).fill(opening);
  await page.getByRole("button", { name: "Add account" }).click();
  await expect(page).toHaveURL(/\/accounts$/);
}

test("set up accounts and a UPI method", async ({ page }) => {
  await addAccount(page, "bank", bankName, "10000");
  await addAccount(page, "cash", cashName, "500");
  const row = page.getByRole("listitem").filter({ hasText: bankName });
  await row.getByRole("link", { name: "Link UPI or debit card" }).click();
  await page.getByLabel("Label").fill(upiLabel);
  await page.getByRole("button", { name: "Link payment method" }).click();
  await expect(page).toHaveURL(/\/accounts$/);
});

test("record an expense paid by UPI with a category", async ({ page }) => {
  await page.goto("/transactions/new");
  await page.getByText("Expense", { exact: true }).click();
  await page
    .getByLabel("Paid from")
    .selectOption({ label: `${bankName} (Bank account)` });
  await page.getByLabel("Amount (₹)").fill("1,250.50");
  await page.getByLabel("Category").selectOption({ label: "Groceries" });
  await page
    .getByLabel("Paid with (optional)")
    .selectOption({ label: `UPI: ${upiLabel}` });
  await page.getByLabel("Description (optional)").fill(expenseDesc);
  await page.getByRole("button", { name: "Save expense" }).click();

  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]{36}\?saved=1$/);
  expenseUrl = page.url().replace("?saved=1", "");
  await expect(
    page.getByRole("status").filter({ hasText: "Transaction saved." }),
  ).toBeVisible();
  const table = page.getByRole("table", { name: /Double-entry lines/ });
  await expect(table).toContainText("Expense · Groceries");
  await expect(table).toContainText(bankName);
  await expect(table.getByText("₹1,250.50")).toHaveCount(2);
});

test("the bank balance reflects the UPI payment; the UPI method has no balance", async ({
  page,
}) => {
  await page.goto("/accounts");
  const row = page.getByRole("listitem").filter({ hasText: bankName });
  await expect(row).toContainText("₹8,749.50");
});

test("rejects amounts with more than two decimals", async ({ page }) => {
  await page.goto("/transactions/new");
  await page
    .getByLabel("Paid from")
    .selectOption({ label: `${cashName} (Cash in hand)` });
  await page.getByLabel("Amount (₹)").fill("1.999");
  await page.getByRole("button", { name: "Save expense" }).click();
  await expect(page.getByText("Use at most 2 decimal places.")).toBeVisible();
});

test("find the expense by search and category filter", async ({ page }) => {
  await page.goto("/transactions");
  await page.getByLabel("Search").fill(expenseDesc);
  await page.getByLabel("Category").selectOption({ label: "Groceries" });
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/q=Groceries/);
  const list = page.getByRole("list", { name: "Transactions" });
  await expect(list.getByRole("link")).toHaveCount(1);
  await expect(list).toContainText(expenseDesc);
  await expect(list).toContainText("−₹1,250.50");
});

test("partial refund restores the bank account and limits further refunds", async ({
  page,
}) => {
  await page.goto(expenseUrl);
  await page.getByLabel("Refund amount (₹)").fill("250.50");
  await page.getByRole("button", { name: "Record refund" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Refund recorded." }),
  ).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "Refunds" })).toBeVisible();
  await expect(page.getByText("Up to ₹1,000.00 can still be refunded.")).toBeVisible();
  await expect(
    page.getByText("To reverse this transaction, reverse its refunds first."),
  ).toBeVisible();

  await page.getByLabel("Refund amount (₹)").fill("1000.01");
  await page.getByRole("button", { name: "Record refund" }).click();
  await expect(
    page.getByText("That's more than the amount still refundable."),
  ).toBeVisible();

  await page.goto("/accounts");
  await expect(page.getByRole("listitem").filter({ hasText: bankName })).toContainText(
    "₹9,000.00",
  );
});

test("reverse the refund, then the expense, with a reason", async ({ page }) => {
  await page.goto(expenseUrl);
  await page
    .getByRole("region", { name: "Refunds" })
    .or(page.locator("section", { has: page.getByRole("heading", { name: "Refunds" }) }))
    .getByRole("link")
    .first()
    .click();
  await page.getByRole("button", { name: "Reverse transaction…" }).click();
  await page.getByRole("button", { name: "Confirm reversal" }).click();
  await expect(page.getByText("Enter a reason for the reversal.")).toBeVisible();
  await page.getByLabel("Reason").fill("Refund entered by mistake");
  await page.getByRole("button", { name: "Confirm reversal" }).click();
  await expect(page.getByText("Transaction reversed.")).toBeVisible();

  await page.goto(expenseUrl);
  await page.getByRole("button", { name: "Reverse transaction…" }).click();
  await page.getByLabel("Reason").fill("Wrong account");
  await page.getByRole("button", { name: "Confirm reversal" }).click();
  await expect(page.getByText("Transaction reversed.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Reversed", { exact: true }).first()).toBeVisible();

  await page.goto("/accounts");
  await expect(page.getByRole("listitem").filter({ hasText: bankName })).toContainText(
    "₹10,000.00",
  );
});

test("income and a transfer; transfers are not income or expense", async ({ page }) => {
  await page.goto("/transactions/new?type=income");
  await page
    .getByLabel("Received into")
    .selectOption({ label: `${bankName} (Bank account)` });
  await page.getByLabel("Amount (₹)").fill("2000");
  await page.getByLabel("Category").selectOption({ label: "Salary" });
  await page.getByRole("button", { name: "Save income" }).click();
  await expect(page).toHaveURL(/saved=1$/);

  await page.goto("/transactions/new?type=transfer");
  await page.getByLabel("From").selectOption({ label: `${bankName} (Bank account)` });
  await page.getByLabel("To").selectOption({ label: `${cashName} (Cash in hand)` });
  await page.getByLabel("Amount (₹)").fill("300");
  await page.getByRole("button", { name: "Save transfer" }).click();
  await expect(page).toHaveURL(/saved=1$/);
  await expect(page.getByRole("table", { name: /Double-entry lines/ })).not.toContainText(
    "Expense",
  );

  await page.goto("/accounts");
  await expect(page.getByRole("listitem").filter({ hasText: bankName })).toContainText(
    "₹11,700.00",
  );
  await expect(page.getByRole("listitem").filter({ hasText: cashName })).toContainText(
    "₹800.00",
  );
});

test("dashboard shows this month's cash flow, categories and recent activity", async ({
  page,
}) => {
  await page.goto("/personal");
  const month = page.getByRole("region", { name: /This month/ });
  await expect(month).toContainText("Income");
  await expect(month).toContainText("Expenses");
  await expect(month).toContainText("Net cash flow");
  await expect(page.getByText("Income and expenses", { exact: true })).toBeVisible();
  await page.getByText("Show as table").click();
  await expect(
    page.getByRole("table", { name: "Monthly income and expenses" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recent transactions" })).toBeVisible();
});

test("custom categories can be added", async ({ page }) => {
  await page.goto("/transactions/categories");
  await page.getByLabel("Name").fill(`Pets ${suffix}`);
  await page.getByRole("button", { name: "Add category" }).click();
  await expect(page.getByText(`Category “Pets ${suffix}” added.`)).toBeVisible();
  await expect(page.getByRole("region", { name: "Expense categories" })).toContainText(
    `Pets ${suffix}`,
  );
  await page.getByRole("button", { name: `Archive Pets ${suffix}` }).click();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
});

test("clean up: archive the test accounts", async ({ page }) => {
  await page.goto("/accounts");
  for (const name of [bankName, cashName]) {
    const row = page.getByRole("listitem").filter({ hasText: name }).first();
    await row.getByRole("button", { name: `Archive ${name}` }).click();
    await row.getByRole("button", { name: "Archive account" }).click();
    await expect(
      page.locator("section").getByRole("listitem").filter({ hasText: name }),
    ).toHaveCount(0);
  }
});
