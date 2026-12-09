import { expect, test } from "@playwright/test";

import { signedInE2EEnabled } from "./env";

/**
 * Signed-in app shell, using the session saved by auth.setup.ts. Requires a
 * NON-PRODUCTION Supabase project and a confirmed test user
 * (see playwright.config.ts). Skipped otherwise.
 */

test.skip(
  !signedInE2EEnabled,
  "Set E2E_SUPABASE_* and E2E_USER_* to run signed-in tests",
);

const ROUTES = [
  { path: "/overview", heading: "Combined Overview", context: "All workspaces" },
  { path: "/personal", heading: "Personal Dashboard", context: "Personal" },
  { path: "/duo", heading: "Duo", context: "Duo" },
  { path: "/group", heading: "Group", context: "Group" },
  { path: "/accounts", heading: "Accounts", context: "Personal" },
  { path: "/transactions", heading: "Transactions", context: "Personal" },
  { path: "/budgets", heading: "Budgets", context: "Personal" },
  { path: "/savings", heading: "Savings goals", context: "Personal" },
  { path: "/investments", heading: "Investments", context: "Personal" },
  { path: "/analytics", heading: "Analytics", context: "Personal" },
] as const;

test.beforeEach(async ({ page }) => {
  // Session comes from the shared storage state (auth.setup.ts).
  await page.goto("/overview");
});

for (const { path, heading, context } of ROUTES) {
  test(`renders ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expect(page.getByText(`Workspace context: ${context}`)).toBeAttached();
    await expect(page).toHaveTitle(new RegExp(`^${heading} · Money Flow$`));
  });
}

test("shows the provisioned Personal workspace", async ({ page, isMobile }) => {
  let container = page.getByRole("complementary");
  if (isMobile) {
    await page.getByRole("button", { name: "Open navigation" }).click();
    container = page.getByRole("dialog", { name: "Navigation" });
  }
  await expect(container.getByText("Personal workspace")).toBeVisible();
  // The switcher names the current workspace (Personal outside /spaces).
  const switcher = container.getByRole("button", {
    name: /^Switch workspace\. Current:/,
  });
  await switcher.click();
  await expect(page.getByRole("menuitem", { name: "New Duo" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Personal" })).toBeVisible();
});

test("signed-in users are sent from sign-in to the overview", async ({ page }) => {
  await page.goto("/login");
  await expect(page).toHaveURL(/\/overview$/);
});

test("settings shows the profile form and saves changes", async ({ page }) => {
  await page.goto("/settings");
  const name = page.getByLabel("Display name");
  await expect(name).toBeVisible();
  await expect(page.getByLabel("Timezone")).toBeVisible();
  const value = `E2E ${Date.now() % 100000}`;
  await name.fill(value);
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Profile saved." }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Display name")).toHaveValue(value);
});

test("dashboard metrics show a ledger amount or an explicit no-data marker", async ({
  page,
}) => {
  await page.goto("/personal");
  const metrics = page.getByRole("region", { name: "Key metrics" });
  for (const label of ["Available balance", "Net worth"]) {
    await expect(metrics).toContainText(label);
  }
  // Each figure is either a formatted INR amount or "—" with "No data yet".
  await expect(metrics).toContainText(/₹[\d,]+\.\d{2}|No data yet/);
  await expect(metrics).toContainText(
    "Excludes investments, credit limits and liabilities",
  );
});

test.describe("desktop navigation", () => {
  test.skip(({ isMobile }) => isMobile, "desktop only");

  test("sidebar navigates and marks the active route", async ({ page }) => {
    const sidebar = page.getByRole("complementary");
    await sidebar.getByRole("link", { name: "Accounts" }).click();
    await expect(page).toHaveURL(/\/accounts$/);
    await expect(sidebar.getByRole("link", { name: "Accounts" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});

test.describe("mobile navigation", () => {
  test.skip(({ isMobile }) => !isMobile, "mobile only");

  test("bottom navigation navigates", async ({ page }) => {
    const bottomNav = page.getByRole("navigation", { name: "Primary" });
    await bottomNav.getByRole("link", { name: "Activity" }).click();
    await expect(page).toHaveURL(/\/transactions$/);
  });

  test("quick-add opens the transaction form", async ({ page }) => {
    const bottomNav = page.getByRole("navigation", { name: "Primary" });
    await bottomNav.getByRole("link", { name: "Add transaction" }).click();
    await expect(page).toHaveURL(/\/transactions\/new$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Add transaction" }),
    ).toBeVisible();
  });

  test("menu sheet closes after navigating", async ({ page }) => {
    await page.getByRole("button", { name: "Open navigation" }).click();
    const sheet = page.getByRole("dialog", { name: "Navigation" });
    await sheet.getByRole("link", { name: "Group", exact: true }).click();
    await expect(page).toHaveURL(/\/group$/);
    await expect(sheet).toBeHidden();
  });
});
