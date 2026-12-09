import { test } from "@playwright/test";

import { expectAccessible } from "./a11y";

/** Signed-out pages; runs without a Supabase project (CI included). */
for (const path of ["/login", "/signup", "/forgot-password", "/login?deleted=1"]) {
  test(`${path} meets WCAG 2.2 AA automated checks`, async ({ page }) => {
    await page.goto(path);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await expectAccessible(page, path);
  });
}
