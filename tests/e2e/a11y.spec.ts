import { test } from "@playwright/test";

import { expectAccessible } from "./a11y";
import { signedInE2EEnabled } from "./env";

/** Signed-in pages, as the E2E user (ADR 0010 §8). */
test.skip(!signedInE2EEnabled, "signed-in E2E not configured");

const PAGES = [
  "/overview",
  "/personal",
  "/duo",
  "/group",
  "/accounts",
  "/accounts/new",
  "/accounts/payment-methods/new",
  "/transactions",
  "/transactions/new",
  "/transactions/categories",
  "/budgets",
  "/investments",
  "/analytics",
  "/settings",
];

for (const path of PAGES) {
  test(`${path} meets WCAG 2.2 AA automated checks`, async ({ page }) => {
    await page.goto(path);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.waitForLoadState("networkidle");
    await expectAccessible(page, path);
  });
}

test("dark theme meets the same checks", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  for (const path of ["/overview", "/transactions", "/analytics", "/settings"]) {
    await page.goto(path);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.waitForLoadState("networkidle");
    await expectAccessible(page, `${path} (dark)`);
  }
});
