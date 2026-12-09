import { randomBytes, randomUUID } from "node:crypto";
import { inflateRawSync } from "node:zlib";

import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { signedInE2EEnabled } from "./env";

/**
 * Phase 10 (ADR 0010 §7): "Download my data" and "Delete my account".
 * Deletion uses a throwaway @example.test user created here through the
 * service role, never the shared E2E user.
 */
test.skip(!signedInE2EEnabled, "signed-in E2E not configured");

function zipNames(bytes: Buffer): string[] {
  const end = bytes.length - 22;
  expect(bytes.readUInt32LE(end)).toBe(0x06054b50);
  const names: string[] = [];
  let p = bytes.readUInt32LE(end + 16);
  for (let i = 0; i < bytes.readUInt16LE(end + 10); i++) {
    const len = bytes.readUInt16LE(p + 28);
    names.push(bytes.subarray(p + 46, p + 46 + len).toString("utf8"));
    p += 46 + len + bytes.readUInt16LE(p + 30) + bytes.readUInt16LE(p + 32);
  }
  return names;
}

function zipEntry(bytes: Buffer, name: string): string {
  let p = 0;
  while (bytes.readUInt32LE(p) === 0x04034b50) {
    const size = bytes.readUInt32LE(p + 18);
    const nameLen = bytes.readUInt16LE(p + 26);
    const extra = bytes.readUInt16LE(p + 28);
    const entry = bytes.subarray(p + 30, p + 30 + nameLen).toString("utf8");
    const start = p + 30 + nameLen + extra;
    if (entry === name)
      return inflateRawSync(bytes.subarray(start, start + size)).toString("utf8");
    p = start + size;
  }
  throw new Error(`${name} not in archive`);
}

test("download my data as a ZIP of CSV files", async ({ page }) => {
  await page.goto("/settings");
  const link = page.getByRole("link", { name: "Download my data" });
  await expect(link).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  expect(download.suggestedFilename()).toMatch(
    /^money-flow-data-\d{4}-\d{2}-\d{2}\.zip$/,
  );
  const bytes = Buffer.from(
    await (await download.createReadStream()).toArray().then(Buffer.concat),
  );
  const names = zipNames(bytes);
  expect(names).toEqual(
    expect.arrayContaining([
      "README.txt",
      "profile.csv",
      "memberships.csv",
      "personal/accounts.csv",
      "personal/transactions.csv",
    ]),
  );
  expect(zipEntry(bytes, "profile.csv")).toContain(process.env.E2E_USER_EMAIL!);
});

test.describe("delete my account", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("deletes the account after the email is typed", async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-signed-in",
      "one disposable user per run",
    );
    const url = process.env.E2E_SUPABASE_URL!;
    const serviceKey = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY;
    test.skip(!serviceKey, "needs the dev service role to create a throwaway user");
    const admin = createClient(url, serviceKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const email = `e2e-delete-${randomUUID().slice(0, 8)}@example.test`;
    const password = `${randomBytes(18).toString("base64url")}aA1!`;
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    expect(error).toBeNull();
    const userId = data.user!.id;

    try {
      await page.goto("/login");
      await page.getByLabel("Email").fill(email);
      await page.getByLabel("Password").fill(password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page).toHaveURL(/\/overview$/);

      await page.goto("/settings");
      await page.getByRole("button", { name: "Delete my account…" }).click();
      const confirm = page.getByLabel("Type your email to confirm");
      await confirm.fill("someone-else@example.test");
      await page.getByRole("button", { name: "Delete my account permanently" }).click();
      await expect(
        page.getByText("Type the email address of this account."),
      ).toBeVisible();

      await confirm.fill(email);
      await page.getByRole("button", { name: "Delete my account permanently" }).click();
      await expect(page).toHaveURL(/\/login\?deleted=1$/);
      await expect(page.getByText("Your account has been deleted.")).toBeVisible();

      const { data: gone } = await admin.auth.admin.getUserById(userId);
      expect(gone.user).toBeNull();

      await page.getByLabel("Email").fill(email);
      await page.getByLabel("Password").fill(password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page).toHaveURL(/\/login/);
      await expect(page.getByRole("alert").first()).toBeVisible();
    } finally {
      // Only if the test failed before deleting it.
      await admin.auth.admin.deleteUser(userId).catch(() => undefined);
    }
  });
});
