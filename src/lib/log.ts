/**
 * Structured server logging that cannot carry financial or personal data
 * (ADR 0010 §6, SECURITY.md).
 *
 * Only the allowlisted fields below are written; anything else passed in is
 * dropped, so a stray amount, description, email or token never reaches the
 * logs. Values are limited to short strings, numbers and booleans.
 */
const ALLOWED_FIELDS = [
  "code",
  "status",
  "route",
  "fn",
  "durationMs",
  "ok",
  "count",
] as const;

type Field = (typeof ALLOWED_FIELDS)[number];
type Value = string | number | boolean;
export type LogFields = Partial<Record<Field, Value | null | undefined>>;
export type LogLevel = "info" | "warn" | "error";

const MAX_STRING = 80;
// Long digit runs look like amounts, account numbers or phone numbers.
const DIGIT_RUN = /\d{7,}/g;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

function clean(value: Value): Value {
  if (typeof value !== "string")
    return Number.isFinite(value) || typeof value === "boolean" ? value : String(value);
  return value
    .replace(EMAIL, "[email]")
    .replace(DIGIT_RUN, "[number]")
    .slice(0, MAX_STRING);
}

export function logRecord(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
): Record<string, Value> {
  const record: Record<string, Value> = { level, event: clean(event) as string };
  for (const key of ALLOWED_FIELDS) {
    const v = fields[key];
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
      record[key] = clean(v);
  }
  return record;
}

export function logEvent(level: LogLevel, event: string, fields?: LogFields): void {
  const line = JSON.stringify(logRecord(level, event, fields));
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  // eslint-disable-next-line no-console -- structured info logs are intended
  else console.log(line);
}
