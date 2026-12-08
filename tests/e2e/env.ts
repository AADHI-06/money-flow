/** Shared E2E settings (see playwright.config.ts). */
export const signedInE2EEnabled = Boolean(
  process.env.E2E_SUPABASE_URL &&
  process.env.E2E_USER_EMAIL &&
  process.env.E2E_USER_PASSWORD,
);

/** Saved session for signed-in projects. Gitignored; contains auth cookies. */
export const SIGNED_IN_STATE = "playwright/.auth/user.json";
