/**
 * Application-wide constants from the frozen product decisions (CLAUDE.md §2, §7).
 * These are defaults, not user preferences; per-user settings arrive in later phases.
 */
export const APP_NAME = "Money Flow";

export const APP_DESCRIPTION =
  "Personal and shared money management for Personal, Duo, and Group workspaces.";

/** INR only. Amounts are persisted as integer paise (BIGINT). */
export const CURRENCY_CODE = "INR" as const;

/** Initial default display timezone. Timestamps are stored in UTC. */
export const DEFAULT_TIMEZONE = "Asia/Kolkata" as const;

/** Financial year starts in April (month index 4, 1-based) and runs to March. */
export const FINANCIAL_YEAR_START_MONTH = 4 as const;
