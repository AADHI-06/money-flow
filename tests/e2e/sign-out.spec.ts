import { expect, test } from "@playwright/test";

import { signedInE2EEnabled } from "./env";

/**
 * Runs last, in its own project: signing out revokes the user's sessions,
 * which would invalidate the shared signed-in state used by other tests.
 */
test.skip(!signedInE2EEnabled, "signed-in E2E not configured");

test("sign out ends the session and protects app pages again", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Password").fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/overview$/);

  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goto("/settings");
  await expect(page).toHaveURL(/\/login\?next=%2Fsettings$/);
});
