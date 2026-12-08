import { expect, type Page, test } from "@playwright/test";

import { signedInE2EEnabled } from "./env";

/**
 * Phase 4 shared spaces against the dev project (ADR 0005):
 * create a Duo → pooled account → contribution from a Personal account
 * (both sides recorded) → contributions by member → shared expense →
 * reverse the contribution (both sides reversed) → invitation link →
 * rename → close (read-only).
 *
 * A second user (E2E_USER2_EMAIL / E2E_USER2_PASSWORD) enables the
 * accept-invitation and realtime test; it is skipped otherwise.
 * Desktop only. The Duo is closed and its accounts kept, as history.
 */
test.skip(
  !signedInE2EEnabled,
  "Set E2E_SUPABASE_* and E2E_USER_* to run signed-in tests",
);
test.skip(({ isMobile }) => isMobile, "desktop only");
test.describe.configure({ mode: "serial" });

const suffix = `${Date.now() % 1_000_000}`;
const duoName = `E2E Duo ${suffix}`;
const poolName = `Pool ${suffix}`;
const personalBank = `Contrib Bank ${suffix}`;
let spaceUrl = "";
let contributionUrl = "";
let inviteLink = "";

const secondUser = {
  email: process.env.E2E_USER2_EMAIL,
  password: process.env.E2E_USER2_PASSWORD,
};

async function addAccount(
  page: Page,
  base: string,
  type: string,
  name: string,
  opening: string,
) {
  await page.goto(`${base}/accounts/new`);
  await page.getByLabel("Account type").selectOption(type);
  await page.getByLabel("Name").fill(name);
  await page.getByLabel(/Opening balance|Amount owed/).fill(opening);
  await page.getByRole("button", { name: "Add account" }).click();
  await expect(page).toHaveURL(new RegExp(`${base}/accounts$`));
}

test("create a Duo; it appears in the switcher and the overview", async ({ page }) => {
  await page.goto("/duo");
  await page.getByLabel("Duo name").fill(duoName);
  await page.getByRole("button", { name: "Create Duo" }).click();
  await expect(page).toHaveURL(/\/spaces\/[0-9a-f-]{36}\?created=1$/);
  spaceUrl = page
    .url()
    .replace("?created=1", "")
    .replace(/^https?:\/\/[^/]+/, "");

  await expect(page.getByRole("heading", { level: 1, name: duoName })).toBeVisible();
  await expect(page.getByText(`Workspace context: Duo · ${duoName}`)).toBeAttached();

  await page.goto("/overview");
  await expect(page.getByRole("link", { name: duoName })).toBeVisible();
});

test("a pooled account and a contribution from a Personal account", async ({ page }) => {
  await addAccount(page, "", "bank", personalBank, "5000");
  await addAccount(page, spaceUrl, "bank", poolName, "0");

  await page.goto(`${spaceUrl}/contributions/new`);
  await page.getByLabel("Into shared account").selectOption({ label: poolName });
  await page.getByLabel("Amount (₹)").fill("1,200");
  await page
    .getByLabel("From my personal account (optional)")
    .selectOption({ label: personalBank });
  await page.getByRole("button", { name: "Record contribution" }).click();

  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]{36}\?saved=1$/);
  contributionUrl = page
    .url()
    .replace("?saved=1", "")
    .replace(/^https?:\/\/[^/]+/, "");
  const lines = page.getByRole("table", { name: /Double-entry lines/ });
  await expect(lines.getByRole("row", { name: new RegExp(poolName) })).toContainText(
    "₹1,200.00",
  );
  await expect(lines.getByRole("row", { name: /Contribution ·/ })).toContainText(
    "₹1,200.00",
  );

  // The shared dashboard credits the contributor; it is not income.
  await page.goto(spaceUrl);
  const contributions = page.getByRole("table", { name: "Net contributions per member" });
  await expect(contributions.getByRole("row", { name: /Total/ })).toContainText(
    "₹1,200.00",
  );

  // The Personal side moved the money out of the chosen account.
  await page.goto("/accounts");
  await expect(
    page.getByRole("listitem").filter({ hasText: personalBank }),
  ).toContainText("₹3,800.00");
});

test("a shared expense is recorded in the space only", async ({ page }) => {
  await page.goto(`${spaceUrl}/transactions/new`);
  await page.getByText("Expense", { exact: true }).click();
  await page
    .getByLabel("Paid from")
    .selectOption({ label: `${poolName} (Bank account)` });
  await page.getByLabel("Amount (₹)").fill("200");
  await page.getByLabel("Description (optional)").fill(`Shared groceries ${suffix}`);
  await page.getByRole("button", { name: "Save expense" }).click();
  await expect(page).toHaveURL(/\/spaces\/.*\/transactions\/[0-9a-f-]{36}\?saved=1$/);

  await page.goto(`${spaceUrl}/accounts`);
  await expect(page.getByRole("listitem").filter({ hasText: poolName })).toContainText(
    "₹1,000.00",
  );
  await page.goto("/transactions");
  await expect(page.getByText(`Shared groceries ${suffix}`)).toHaveCount(0);
});

test("reversing the contribution reverses both sides", async ({ page }) => {
  await page.goto(contributionUrl);
  await page.getByRole("button", { name: "Reverse transaction…" }).click();
  await page.getByLabel("Reason").fill("E2E correction");
  await page.getByRole("button", { name: "Confirm reversal" }).click();
  await expect(page).toHaveURL(/\?reversed=1$/);
  await expect(page.getByText("Reversed", { exact: true })).toBeVisible();

  await page.goto("/accounts");
  await expect(
    page.getByRole("listitem").filter({ hasText: personalBank }),
  ).toContainText("₹5,000.00");
});

test("an invitation link is shown once, even when it fills the Duo", async ({ page }) => {
  await page.goto(`${spaceUrl}/members`);
  await page.getByRole("button", { name: "Create invitation link" }).click();
  const link = page.getByRole("textbox", { name: "Invitation link" });
  await expect(link).toHaveValue(/\/invite\/[A-Za-z0-9_-]{43}$/);
  inviteLink = await link.inputValue();

  await page.reload();
  await expect(page.getByRole("textbox", { name: "Invitation link" })).toHaveCount(0);
  await expect(page.getByText("Open link")).toBeVisible();
});

test("a second member accepts and sees changes without reloading", async ({
  page,
  browser,
}) => {
  test.skip(!secondUser.email || !secondUser.password, "Set E2E_USER2_* to run");
  const other = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const partner = await other.newPage();
  await partner.goto(inviteLink.replace(/^https?:\/\/[^/]+/, ""));
  await expect(partner).toHaveURL(/\/login\?next=%2Finvite%2F/);
  await partner.getByLabel("Email").fill(secondUser.email!);
  await partner.getByLabel("Password").fill(secondUser.password!);
  await partner.getByRole("button", { name: "Sign in" }).click();
  await expect(partner.getByRole("heading", { name: `Join “${duoName}”` })).toBeVisible();
  await partner.getByRole("button", { name: "Accept and join" }).click();
  await expect(partner).toHaveURL(/\/spaces\/[0-9a-f-]{36}\?joined=1$/);

  // The partner watches the accounts page while the owner adds an account.
  await partner.goto(`${spaceUrl}/accounts`);
  await addAccount(page, spaceUrl, "cash", `Kitty ${suffix}`, "50");
  await expect(partner.getByText(`Kitty ${suffix}`)).toBeVisible({ timeout: 15_000 });

  // Members cannot manage accounts or members.
  await expect(partner.getByRole("link", { name: "Add account" })).toHaveCount(0);
  await partner.goto(`${spaceUrl}/members`);
  await expect(
    partner.getByRole("button", { name: "Create invitation link" }),
  ).toHaveCount(0);
  await other.close();
});

test("rename, then close: the space becomes read-only", async ({ page }) => {
  await page.goto(`${spaceUrl}/settings`);
  await page.getByLabel("Name", { exact: true }).fill(`${duoName} (old)`);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Name saved.")).toBeVisible();

  await page.getByLabel("Type close to confirm").fill("close");
  await page.getByRole("button", { name: "Close this space" }).click();
  await expect(page).toHaveURL(/\?closed=1$/);
  await expect(page.getByText("This space is closed.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Add transaction" })).toHaveCount(0);

  await page.goto(`${spaceUrl}/transactions/new`);
  await expect(page.getByRole("heading", { name: /not found/i })).toBeVisible();

  // Tidy the Personal side: archive the account used for the contribution.
  await page.goto("/accounts");
  const row = page.getByRole("listitem").filter({ hasText: personalBank });
  await row.getByRole("button", { name: `Archive ${personalBank}` }).click();
  await row.getByRole("button", { name: "Archive account" }).click();
});
