import { expect, test } from "@playwright/test";

/**
 * Signed-out behaviour. Runs without a real Supabase project: no session
 * cookie exists, so no request leaves the app server.
 */

const PROTECTED = [
  "/overview",
  "/personal",
  "/duo",
  "/group",
  "/accounts",
  "/transactions",
  "/budgets",
  "/investments",
  "/settings",
  "/reset-password",
  "/accounts/new",
  "/accounts/payment-methods/new",
  "/transactions/new",
  "/transactions/categories",
  "/transactions/00000000-0000-4000-8000-000000000000",
];

test.describe("route protection", () => {
  for (const path of PROTECTED) {
    test(`redirects signed-out visitors from ${path} to sign in`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(
        new RegExp(`/login\\?next=${encodeURIComponent(path).replace(/%2F/g, "%2F")}$`),
      );
      await expect(
        page.getByRole("heading", { level: 1, name: "Sign in" }),
      ).toBeVisible();
    });
  }

  test("root goes to the overview, which requires sign-in", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login\?next=%2Foverview$/);
  });

  test("unknown routes do not reveal anything to signed-out visitors", async ({
    page,
  }) => {
    await page.goto("/does-not-exist");
    await expect(page).toHaveURL(/\/login/);
  });

  test("protected app markup is never served to signed-out visitors", async ({
    request,
  }) => {
    const res = await request.get("/settings", { maxRedirects: 0 });
    expect(res.status()).toBe(307);
    expect(res.headers()["location"]).toContain("/login");
    expect(await res.text()).not.toContain("Profile");
  });
});

test.describe("auth pages", () => {
  test("sign-in page renders an accessible form", async ({ page }) => {
    await page.goto("/login");
    await expect(page).toHaveTitle("Sign in · Money Flow");
    await expect(page.getByLabel("Email")).toBeVisible();
    await expect(page.getByLabel("Password")).toBeVisible();
    await expect(page.getByRole("link", { name: "Forgot password?" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Create an account" })).toHaveAttribute(
      "href",
      "/signup",
    );
  });

  test("sign-up page renders with password guidance", async ({ page }) => {
    await page.goto("/signup");
    await expect(
      page.getByRole("heading", { level: 1, name: "Create your account" }),
    ).toBeVisible();
    await expect(
      page.getByText("At least 10 characters, including a letter and a number."),
    ).toBeVisible();
  });

  test("forgot-password page renders", async ({ page }) => {
    await page.goto("/forgot-password");
    await expect(
      page.getByRole("heading", { level: 1, name: "Reset your password" }),
    ).toBeVisible();
  });

  test("an invalid email link shows a clear message", async ({ page }) => {
    await page.goto("/auth/confirm?token_hash=bogus");
    await expect(page).toHaveURL(/\/login\?error=link_invalid$/);
    await expect(
      page.getByRole("alert").filter({ hasText: "invalid or has expired" }),
    ).toBeVisible();
  });

  test("the confirm route refuses open redirects", async ({ request }) => {
    const res = await request.get("/auth/confirm?next=//evil.example", {
      maxRedirects: 0,
    });
    const location = res.headers()["location"] ?? "";
    expect(location).not.toContain("evil.example");
  });
});

test.describe("server-side validation", () => {
  test("sign-in reports field errors without contacting Supabase", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill("not-an-email");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await expect(page.getByText("Enter your password.")).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveValue("not-an-email");
    await expect(page.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");
  });

  test("sign-up enforces the password policy", async ({ page }) => {
    await page.goto("/signup");
    await page.getByLabel("Email").fill("someone@example.test");
    await page.getByLabel("Password").fill("short");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Use at least 10 characters.")).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveValue("someone@example.test");
    await expect(page.getByLabel("Password")).toHaveValue("");
  });

  test("an unreachable auth backend fails closed with a neutral message", async ({
    page,
  }) => {
    test.skip(
      Boolean(process.env.E2E_SUPABASE_URL),
      "only meaningful against the placeholder backend",
    );
    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill("someone@example.test");
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Something went wrong" }),
    ).toBeVisible();
  });
});

test.describe("theme", () => {
  test("can be switched on the sign-in page", async ({ page }) => {
    await page.goto("/login");
    const html = page.locator("html");
    await page.getByRole("button", { name: "Change theme" }).click();
    await page.getByRole("menuitemradio", { name: "Dark" }).click();
    await expect(html).toHaveClass(/\bdark\b/);
    await expect(page.getByRole("menu")).toBeHidden();
    await page.getByRole("button", { name: "Change theme" }).click();
    await page.getByRole("menuitemradio", { name: "Light" }).click();
    await expect(html).not.toHaveClass(/\bdark\b/);
  });
});

test.describe("home screen install", () => {
  test("the manifest and icons load without signing in", async ({ request }) => {
    const res = await request.get("/manifest.webmanifest");
    expect(res.status()).toBe(200);
    const manifest = await res.json();
    expect(manifest).toMatchObject({
      name: "Money Flow",
      start_url: "/overview",
      display: "standalone",
    });
    for (const icon of manifest.icons as { src: string }[]) {
      const img = await request.get(icon.src);
      expect(img.status(), icon.src).toBe(200);
      expect(img.headers()["content-type"]).toBe("image/png");
    }
  });

  test("iOS can add the app to the home screen", async ({ page, request }) => {
    await page.goto("/login");
    // Full-screen when opened from the home screen, with its own icon.
    await expect(
      page.locator('meta[name$="mobile-web-app-capable"][content="yes"]'),
    ).toBeAttached();
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute(
      "content",
      "Money Flow",
    );
    await expect(page.locator('link[rel="manifest"]')).toBeAttached();
    const touchIcon = page.locator('link[rel="apple-touch-icon"]');
    await expect(touchIcon).toBeAttached();
    const href = await touchIcon.getAttribute("href");
    expect((await request.get(href!)).status()).toBe(200);
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
      "content",
      /viewport-fit=cover/,
    );
  });
});

test.describe("operations and security headers", () => {
  test("the health check is public and reveals only status", async ({ request }) => {
    const res = await request.get("/api/health");
    // The E2E build points at an unreachable placeholder Supabase address
    // unless a real project is configured.
    expect([200, 503]).toContain(res.status());
    expect(res.headers()["cache-control"]).toContain("no-store");
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["checks", "status", "version"]);
    expect(JSON.stringify(body)).not.toMatch(/supabase\.co|key|@/);
  });

  test("pages send the security headers", async ({ request }) => {
    const res = await request.get("/login");
    const h = res.headers();
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["strict-transport-security"]).toContain("max-age=63072000");
    const csp = h["content-security-policy"];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-eval");
  });
});
