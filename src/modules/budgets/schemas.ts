import { z } from "zod";

import { parseRupees, type Paise } from "@/lib/money/paise";
import { amount, common } from "@/modules/transactions/schemas";

/*
 * Budget form input (ADR 0007 §1). The database validates everything again;
 * these give field-level messages.
 */

export const MAX_BUDGET_CATEGORIES = 50;

const name = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(80, "Use at most 80 characters.");

const warnAt = z
  .string()
  .trim()
  .refine((v) => /^\d{1,3}$/.test(v) && Number(v) >= 1 && Number(v) <= 100, {
    message: "Enter a whole number from 1 to 100.",
  })
  .transform(Number);

/** Optional overall limit: empty means none. */
const overall = z
  .string()
  .trim()
  .transform((v, ctx): Paise | null => {
    if (v === "") return null;
    const parsed = parseRupees(v);
    if (!parsed.ok) {
      ctx.addIssue({
        code: "custom",
        message: parsed.error.replace("an amount", "a limit"),
      });
      return z.NEVER;
    }
    return parsed.paise;
  });

const month = z
  .string()
  .trim()
  .refine((v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v), "Choose a month.");

export const createBudgetSchema = z
  .object({
    name,
    period: z.enum(["monthly", "custom"], { error: "Choose how often it repeats." }),
    startMonth: z.string(),
    startsOn: z.string(),
    endsOn: z.string(),
    overall,
    warnAt,
    idempotencyKey: common.idempotencyKey,
  })
  .transform((v, ctx) => {
    if (v.period === "monthly") {
      const m = month.safeParse(v.startMonth);
      if (!m.success) {
        ctx.addIssue({
          code: "custom",
          path: ["startMonth"],
          message: "Choose a month.",
        });
        return z.NEVER;
      }
      return { ...v, startsOn: `${m.data}-01`, endsOn: null };
    }
    const starts = common.date.safeParse(v.startsOn);
    const ends = common.date.safeParse(v.endsOn);
    if (!starts.success)
      ctx.addIssue({
        code: "custom",
        path: ["startsOn"],
        message: "Enter a valid date.",
      });
    if (!ends.success)
      ctx.addIssue({ code: "custom", path: ["endsOn"], message: "Enter a valid date." });
    if (!starts.success || !ends.success) return z.NEVER;
    if (ends.data < starts.data) {
      ctx.addIssue({
        code: "custom",
        path: ["endsOn"],
        message: "The end date must be on or after the start date.",
      });
      return z.NEVER;
    }
    return { ...v, startsOn: starts.data, endsOn: ends.data as string | null };
  });

export const updateBudgetSchema = z.object({
  budgetId: z.uuid({ error: "Please reload the page and try again." }),
  name,
  overall,
  warnAt,
});

export const archiveBudgetSchema = z.object({
  budgetId: z.uuid({ error: "Please reload the page and try again." }),
});

export const limitField = (categoryId: string) => `limit_${categoryId}`;

export type LimitsResult =
  | { ok: true; limits: { categoryId: string; limitPaise: Paise }[] }
  | { ok: false; errors: Record<string, string> };

/**
 * Category limits from `limit_<categoryId>` fields; empty fields are skipped.
 * Only categories in `allowed` are read, so a crafted field name is ignored.
 */
export function parseLimits(
  formData: FormData,
  allowed: readonly string[],
): LimitsResult {
  const limits: { categoryId: string; limitPaise: Paise }[] = [];
  const errors: Record<string, string> = {};
  const limitAmount = amount("a limit");
  for (const id of allowed) {
    const raw = formData.get(limitField(id));
    if (typeof raw !== "string" || raw.trim() === "") continue;
    const parsed = limitAmount.safeParse(raw);
    if (parsed.success) limits.push({ categoryId: id, limitPaise: parsed.data });
    else errors[limitField(id)] = parsed.error.issues[0]?.message ?? "Enter a limit.";
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  if (limits.length > MAX_BUDGET_CATEGORIES)
    return {
      ok: false,
      errors: { limits: `Set at most ${MAX_BUDGET_CATEGORIES} category limits.` },
    };
  return { ok: true, limits };
}
