import { expect, type Page, test } from "@playwright/test";

import { signedInE2EEnabled } from "./env";

/**
 * Phase 6 budgets and savings goals against the dev project (ADR 0007), in a
 * fresh Duo so the amounts are exact: shared account → categorised expense →
 * budget shows "Near limit" → savings goal → deposit (a transfer, not
 * spending) → withdraw → archive the budget → close the space.
 * Desktop only. The Duo is closed and its records kept, as history.
 */
test.skip(
  !signedInE2EEnabled,
  "Set E2E_SUPABASE_* and E2E_USER_* to run signed-in tests",
);
test.skip(({ isMobile }) => isMobile, "desktop only");
test.describe.configure({ mode: "serial" });

const suffix = `${Date.now() % 1_000_000}`;
const duoName = `E2E Budget ${suffix}`;
const bank = `Joint Bank ${suffix}`;
const savings = `Joint Savings ${suffix}`;
const budgetName = `Household ${suffix}`;
const goalName = `Trip ${suffix}`;
let spaceUrl = "";
let goalUrl = "";

const card = (page: Page, title: string) =>
  page.locator("[data-slot=card]").filter({ hasText: title });

test("Personal budgets and savings pages are available", async ({ page }) => {
  await page.goto("/budgets");
  await expect(page.getByRole("heading", { name: "Budgets", level: 1 })).toBeVisible();
  await page.goto("/savings");
  await expect(
    page.getByRole("heading", { name: "Savings goals", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation").getByRole("link", { name: "Savings goals" }).first(),
  ).toBeVisible();
});

test("set up a Duo with a joint and a savings account", async ({ page }) => {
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
});

test("a budget tracks categorised spending and warns near the limit", async ({
  page,
}) => {
  await page.goto(spaceUrl);
  await page
    .getByRole("navigation", { name: `${duoName} sections` })
    .getByRole("link", { name: "Budgets" })
    .click();
  await expect(page).toHaveURL(new RegExp(`${spaceUrl}/budgets$`));
  await expect(page.getByText("No budgets yet.")).toBeVisible();
  await page.getByRole("link", { name: "New budget" }).click();

  await page.getByLabel("Name").fill(budgetName);
  await page.getByLabel("Groceries", { exact: true }).fill("1,000");
  await expect(page.getByText("Category limits add up to ₹1,000.00.")).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("budget-form.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Create budget" }).click();
  await expect(page).toHaveURL(new RegExp(`${spaceUrl}/budgets\\?created=1$`));
  const budget = card(page, budgetName);
  await expect(budget).toContainText("₹0.00 of ₹1,000.00 used · 0% · On track");

  await page.goto(`${spaceUrl}/transactions/new`);
  await page.getByText("Expense", { exact: true }).click();
  await page.getByLabel("Paid from").selectOption({ label: `${bank} (Bank account)` });
  await page.getByLabel("Amount (₹)").fill("850");
  await page.getByLabel("Category").selectOption({ label: "Groceries" });
  await page.getByRole("button", { name: "Save expense" }).click();
  await expect(page).toHaveURL(/\?saved=1$/);

  await page.goto(`${spaceUrl}/budgets`);
  await expect(card(page, budgetName)).toContainText(
    "₹850.00 of ₹1,000.00 used · 85% · Near limit · ₹150.00 left",
  );
  await page.screenshot({ path: test.info().outputPath("budgets.png"), fullPage: true });
});

test("a savings goal takes deposits as transfers, not spending", async ({ page }) => {
  await page.goto(`${spaceUrl}/savings`);
  await page.getByRole("link", { name: "New goal" }).click();
  await page.getByLabel("Name").fill(goalName);
  await page.getByLabel("Target (₹)").fill("5000");
  await page.getByLabel("Kept in").selectOption({ label: savings });
  await page.getByRole("button", { name: "Create goal" }).click();
  await expect(page).toHaveURL(/\/savings\/[0-9a-f-]{36}\?created=1$/);
  goalUrl = page
    .url()
    .replace("?created=1", "")
    .replace(/^https?:\/\/[^/]+/, "");

  const add = card(page, "Add money");
  await add.getByLabel("From").selectOption({ label: bank });
  await add.getByLabel("Amount (₹)").fill("300");
  await add.getByRole("button", { name: "Add to goal" }).click();
  await expect(page).toHaveURL(/\?deposited=1$/);
  await expect(page.getByText("₹300.00 of ₹5,000.00 saved · 6%").first()).toBeVisible();

  const out = card(page, "Withdraw");
  await out.getByLabel("To").selectOption({ label: bank });
  await out.getByLabel("Amount (₹)").fill("400");
  await out.getByRole("button", { name: "Withdraw" }).click();
  await expect(page.getByText("That's more than this goal holds.")).toBeVisible();
  await out.getByLabel("Amount (₹)").fill("100");
  await out.getByRole("button", { name: "Withdraw" }).click();
  await expect(page).toHaveURL(/\?withdrawn=1$/);
  await expect(page.getByText("₹200.00 of ₹5,000.00 saved · 4%").first()).toBeVisible();
  const history = page.getByRole("region", { name: "History" });
  await expect(history.getByRole("link")).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath("goal.png"), fullPage: true });

  // Saving moved money but didn't add to spending.
  await page.goto(`${spaceUrl}/budgets`);
  await expect(card(page, budgetName)).toContainText("₹850.00 of ₹1,000.00 used");
  await page.goto(spaceUrl);
  await expect(card(page, "Savings goals")).toContainText(goalName);
  await expect(card(page, "Budgets").first()).toContainText("Near limit");
});

test("archive the budget and close the space", async ({ page }) => {
  await page.goto(`${spaceUrl}/budgets`);
  await card(page, budgetName)
    .getByRole("link", { name: `Edit ${budgetName}` })
    .click();
  await page.getByRole("button", { name: "Archive budget…" }).click();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page).toHaveURL(/\/budgets\?archived=1$/);
  await expect(page.getByText("No budgets yet.")).toBeVisible();

  await page.goto(`${spaceUrl}/settings`);
  await page.getByLabel("Type close to confirm").fill("close");
  await page.getByRole("button", { name: "Close this space" }).click();
  await expect(page).toHaveURL(/\?closed=1$/);
  await page.goto(goalUrl);
  await expect(page.getByText("This space is closed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to goal" })).toHaveCount(0);
});
