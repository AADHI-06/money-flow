import { expect, test as setup } from "@playwright/test";

import { SIGNED_IN_STATE, signedInE2EEnabled } from "./env";

/**
 * Signs the E2E test user in ONCE and saves the session for the signed-in
 * projects (keeps well under the app's sign-in rate limit).
 */
setup("sign in test user", async ({ page }) => {
  setup.skip(!signedInE2EEnabled, "signed-in E2E not configured");
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Password").fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await page.context().storageState({ path: SIGNED_IN_STATE });
});
