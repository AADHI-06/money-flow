import { z } from "zod";

import { DEFAULT_TIMEZONE } from "@/config/app";

import { displayNameSchema } from "./schemas";

/**
 * ICU's `Intl.supportedValuesOf("timeZone")` lists some zones only under
 * legacy names (notably `Asia/Calcutta` instead of `Asia/Kolkata`, the app
 * default). Present the current IANA names instead.
 */
const MODERN_NAMES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Europe/Kiev": "Europe/Kyiv",
};

/** True for any IANA zone name (canonical or alias) the runtime understands. */
export function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Sorted, de-duplicated timezone options using modern names, always including
 * the app default and the user's current value so a saved value is never
 * silently replaced by the first option.
 */
export function timezoneOptions(current?: string | null): string[] {
  const names = new Set<string>();
  for (const tz of Intl.supportedValuesOf("timeZone")) {
    const modern = MODERN_NAMES[tz];
    names.add(modern && isValidTimeZone(modern) ? modern : tz);
  }
  names.add(DEFAULT_TIMEZONE);
  if (current && isValidTimeZone(current)) names.add(current);
  return [...names].sort((a, b) => a.localeCompare(b));
}

export const profileSchema = z.object({
  displayName: displayNameSchema,
  timezone: z.string().trim().refine(isValidTimeZone, "Choose a valid timezone."),
});

export type ProfileInput = z.input<typeof profileSchema>;
