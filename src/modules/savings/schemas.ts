import { z } from "zod";

import { amount, common, optionalUuid } from "@/modules/transactions/schemas";

/* Savings goal form input (ADR 0007 §3). The database checks it all again. */

const goalId = z.uuid({ error: "Please reload the page and try again." });

const name = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(80, "Use at most 80 characters.");

/** Optional target date: empty means none. */
const targetDate = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || common.date.safeParse(v).success, "Enter a valid date.");

export const createGoalSchema = z.object({
  name,
  target: amount("a target"),
  targetDate,
  accountId: z.uuid({ error: "Choose the account the savings are kept in." }),
  idempotencyKey: common.idempotencyKey,
});

export const updateGoalSchema = z.object({
  goalId,
  name,
  target: amount("a target"),
  targetDate,
});

export const goalStatusSchema = z.object({
  goalId,
  status: z.enum(["completed", "archived"]),
});

/**
 * A deposit names one source: `fromAccountId` (an account of the goal's
 * workspace) or `personalAccountId` (your own Personal account, shared goals
 * only). The form sends one `source` field as "space:<id>" or "personal:<id>".
 */
export const depositSchema = z
  .object({
    goalId,
    source: z.string().trim(),
    amount: amount("an amount"),
    date: common.date,
    note: common.description,
    idempotencyKey: common.idempotencyKey,
  })
  .transform((v, ctx) => {
    const match = /^(space|personal):(.+)$/.exec(v.source);
    const id = match ? optionalUuid.safeParse(match[2]) : null;
    if (!match || !id?.success || !id.data) {
      ctx.addIssue({ code: "custom", path: ["source"], message: "Choose an account." });
      return z.NEVER;
    }
    return {
      ...v,
      fromAccountId: match[1] === "space" ? id.data : null,
      personalAccountId: match[1] === "personal" ? id.data : null,
    };
  });

export const withdrawSchema = z.object({
  goalId,
  toAccountId: z.uuid({ error: "Choose an account." }),
  amount: amount("an amount"),
  date: common.date,
  note: common.description,
  idempotencyKey: common.idempotencyKey,
});
