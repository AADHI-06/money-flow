import { DEFAULT_TIMEZONE } from "@/config/app";

/**
 * Today's calendar date (YYYY-MM-DD) in a timezone. Timestamps are stored in
 * UTC; calendar dates such as a transaction's effective date are chosen in
 * the user's timezone (CLAUDE.md §7).
 */
export function todayInTimeZone(
  timeZone: string = DEFAULT_TIMEZONE,
  now = new Date(),
): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
