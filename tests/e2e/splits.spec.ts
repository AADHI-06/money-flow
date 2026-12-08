import { expect, type Page, test } from "@playwright/test";

import { signedInE2EEnabled } from "./env";

/**
 * Phase 5 split expenses and settlements against the dev project (ADR 0006):
 * create a Duo → split an expense paid from a Personal account (percentage
 * preview) → split breakdown and Personal side → dashboard share → balances
 * → reverse the split (both sides) → close.
 *
 * A second user (E2E_USER2_EMAIL / E2E_USER2_PASSWORD) enables the
 * two-person split, partial settlement and realtime test; skipped otherwise.
 * Desktop only. The Duo is closed and its records kept, as history.
 */
test.skip(
  !signedInE2EEnabled,
  "Set E2E_SUPABASE_* and E2E_USER_* to run signed-in tests",
);
test.skip(({ isMobile }) => isMobile, "desktop only");
test.describe.configure({ mode: "serial" });

const suffix = `${Date.now() % 1_000_000}`;
const duoName = `E2E Split ${suffix}`;
const personalBank = `Split Bank ${suffix}`;
let spaceUrl = "";
let splitUrl = "";

const secondUser = {
  email: process.env.E2E_USER2_EMAIL,
  password: process.env.E2E_USER2_PASSWORD,
};

async function bankBalance(page: Page, name: string) {
  await page.goto("/accounts");
  return page.getByRole("listitem").filter({ hasText: name });
}

test("set up a Duo and a personal bank account", async ({ page }) => {
  await page.goto("/duo");
  await page.getByLabel("Duo name").fill(duoName);
  await page.getByRole("button", { name: "Create Duo" }).click();
  await expect(page).toHaveURL(/\/spaces\/[0-9a-f-]{36}\?created=1$/);
  spaceUrl = page
    .url()
    .replace("?created=1", "")
    .replace(/^https?:\/\/[^/]+/, "");

  await page.goto("/accounts/new");
  await page.getByLabel("Account type").selectOption("bank");
  await page.getByLabel("Name").fill(personalBank);
  await page.getByLabel(/Opening balance/).fill("2000");
  await page.getByRole("button", { name: "Add account" }).click();
  await expect(page).toHaveURL(/\/accounts$/);
});

test("split an expense paid from a personal account, with a live preview", async ({
  page,
}) => {
  // The space needs no pooled account for split expenses.
  await page.goto(spaceUrl);
  await expect(page.getByText("Split expenses", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Split an expense" }).first().click();
  await expect(page).toHaveURL(new RegExp(`${spaceUrl}/splits/new$`));

  await page.getByLabel("Amount (₹)").fill("1,000");
  await page.getByLabel("Description (optional)").fill(`Groceries ${suffix}`);
  await page.getByText("Percentages", { exact: true }).click();
  const share = page.getByRole("textbox", { name: /^Percentages for/ });
  await share.fill("60");
  await expect(
    page.getByText("Entered 60% of 100%. The percentages must add up to 100%."),
  ).toBeVisible();
  await share.fill("100");
  await expect(page.getByText("Shares add up to ₹1,000.00.")).toBeVisible();

  await page
    .getByLabel("Paid from my personal account (optional)")
    .selectOption({ label: personalBank });
  await page.screenshot({
    path: test.info().outputPath("split-form.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Save split expense" }).click();

  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]{36}\?saved=1$/);
  splitUrl = page
    .url()
    .replace("?saved=1", "")
    .replace(/^https?:\/\/[^/]+/, "");
  await expect(page.getByText(/Paid by .* · Percentages/)).toBeVisible();
  const shares = page.getByRole("table", { name: /share of this expense/ });
  await expect(shares).toContainText("100%");
  await expect(shares).toContainText("₹1,000.00");
  const lines = page.getByRole("table", { name: /Double-entry lines/ });
  await expect(lines.getByRole("row", { name: /Paid by ·/ })).toContainText("₹1,000.00");
  // No refunds on split expenses (ADR 0006 Q4).
  await expect(page.getByRole("heading", { name: "Record a refund" })).toHaveCount(0);
  await page.screenshot({
    path: test.info().outputPath("split-detail.png"),
    fullPage: true,
  });

  // The Personal side moved the money but is not Personal spending.
  await expect(await bankBalance(page, personalBank)).toContainText("₹1,000.00");
  await page.goto("/transactions");
  await expect(page.getByText(`Paid for ${duoName}: Groceries ${suffix}`)).toBeVisible();
});

test("the dashboard and balances page show your share and balance", async ({ page }) => {
  await page.goto(spaceUrl);
  const card = page.locator("[data-slot=card]").filter({ hasText: "Split expenses" });
  await expect(card).toContainText("Your share this month");
  await expect(card).toContainText("₹1,000.00");
  await expect(card).toContainText("Settled up");

  await page.getByRole("link", { name: "See balances" }).click();
  await expect(page).toHaveURL(new RegExp(`${spaceUrl}/balances$`));
  await expect(page.getByText("You're settled up")).toBeVisible();
  await expect(page.getByText("Everyone is settled up.")).toBeVisible();
  await expect(page.getByText("No settlements yet.")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("balances.png"), fullPage: true });
});

test("a second member shares a split, settles part of it, and sees it live", async ({
  page,
  browser,
}) => {
  test.skip(!secondUser.email || !secondUser.password, "Set E2E_USER2_* to run");
  await page.goto(`${spaceUrl}/members`);
  await page.getByRole("button", { name: "Create invitation link" }).click();
  const link = await page.getByRole("textbox", { name: "Invitation link" }).inputValue();

  const other = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const partner = await other.newPage();
  await partner.goto(link.replace(/^https?:\/\/[^/]+/, ""));
  await partner.getByLabel("Email").fill(secondUser.email!);
  await partner.getByLabel("Password").fill(secondUser.password!);
  await partner.getByRole("button", { name: "Sign in" }).click();
  await partner.getByRole("button", { name: "Accept and join" }).click();
  await expect(partner).toHaveURL(/\/spaces\/[0-9a-f-]{36}\?joined=1$/);

  // Owner splits ₹900 equally between both.
  await page.goto(`${spaceUrl}/splits/new`);
  await page.getByLabel("Amount (₹)").fill("900");
  await expect(page.getByText("Shares add up to ₹900.00.")).toBeVisible();
  await page.getByRole("button", { name: "Save split expense" }).click();
  await expect(page).toHaveURL(/\?saved=1$/);

  await partner.goto(`${spaceUrl}/balances`);
  await expect(partner.getByText("You owe ₹450.00")).toBeVisible();
  await partner.getByLabel("Amount (₹)").fill("200");
  await partner.getByRole("button", { name: "Record settlement" }).click();
  await expect(partner).toHaveURL(/\/balances\?settled=1$/);
  await expect(partner.getByText("You owe ₹250.00")).toBeVisible();

  // The owner's open balances page updates without a reload.
  await page.goto(`${spaceUrl}/balances`);
  await expect(page.getByText("You are owed ₹250.00")).toBeVisible({ timeout: 15_000 });
  await partner.getByLabel("Amount (₹)").fill("250");
  await partner.getByRole("button", { name: "Record settlement" }).click();
  await expect(page.getByText("You're settled up")).toBeVisible({ timeout: 15_000 });
  await other.close();
});

test("reversing the split reverses both sides and cancels the split", async ({
  page,
}) => {
  await page.goto(splitUrl);
  await page.getByRole("button", { name: "Reverse transaction…" }).click();
  await page.getByLabel("Reason").fill("E2E correction");
  await page.getByRole("button", { name: "Confirm reversal" }).click();
  await expect(page).toHaveURL(/\?reversed=1$/);
  await expect(page.getByText(/Cancelled by the reversal/)).toBeVisible();
  await expect(await bankBalance(page, personalBank)).toContainText("₹2,000.00");
});

test("close the space and archive the personal account", async ({ page }) => {
  await page.goto(`${spaceUrl}/settings`);
  await page.getByLabel("Type close to confirm").fill("close");
  await page.getByRole("button", { name: "Close this space" }).click();
  await expect(page).toHaveURL(/\?closed=1$/);
  await page.goto(`${spaceUrl}/splits/new`);
  await expect(page.getByRole("heading", { name: /not found/i })).toBeVisible();

  await page.goto("/accounts");
  const row = page.getByRole("listitem").filter({ hasText: personalBank });
  await row.getByRole("button", { name: `Archive ${personalBank}` }).click();
  await row.getByRole("button", { name: "Archive account" }).click();
});
