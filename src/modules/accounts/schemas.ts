import { z } from "zod";

import { parseRupees } from "@/lib/money/paise";

import { ACCOUNT_TYPES } from "./model";

const trimmedOptional = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .transform((v) => (v.length === 0 ? null : v));

/** Rupee text → paise (bigint). Accepts zero when `allowZero`. */
const rupees = (options: { allowZero?: boolean } = {}) =>
  z.string().transform((value, ctx) => {
    const result = parseRupees(value, options);
    if (!result.ok) {
      ctx.addIssue({ code: "custom", message: result.error });
      return z.NEVER;
    }
    return result.paise;
  });

function isoDateWithin(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    return false;
  const max = new Date();
  max.setUTCDate(max.getUTCDate() + 366);
  return value >= "1900-01-01" && date <= max;
}

export const idempotencyKeySchema = z.uuid({
  error: "Please reload the page and try again.",
});

export const createAccountSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Enter an account name.")
      .max(80, "Use at most 80 characters."),
    type: z.enum(ACCOUNT_TYPES, { error: "Choose an account type." }),
    openingBalance: rupees({ allowZero: true }),
    openingDate: z.string().refine(isoDateWithin, "Enter a valid date."),
    institutionLabel: trimmedOptional(80, "Use at most 80 characters."),
    creditLimit: z.string().trim(),
    idempotencyKey: idempotencyKeySchema,
  })
  .transform((value, ctx) => {
    let creditLimitPaise: bigint | null = null;
    if (value.creditLimit.length > 0) {
      if (value.type !== "credit_card") {
        ctx.addIssue({
          code: "custom",
          path: ["creditLimit"],
          message: "Only credit cards have a credit limit.",
        });
        return z.NEVER;
      }
      const parsed = parseRupees(value.creditLimit, { allowZero: true });
      if (!parsed.ok) {
        ctx.addIssue({ code: "custom", path: ["creditLimit"], message: parsed.error });
        return z.NEVER;
      }
      creditLimitPaise = parsed.paise;
    }
    return { ...value, creditLimitPaise };
  });

export type CreateAccountInput = z.output<typeof createAccountSchema>;

export const INSTRUMENT_TYPES = ["upi", "debit_card", "other"] as const;

export const createInstrumentSchema = z
  .object({
    type: z.enum(INSTRUMENT_TYPES, { error: "Choose a payment method type." }),
    label: z
      .string()
      .trim()
      .min(1, "Enter a label, like “GPay” or “HDFC debit card”.")
      .max(60, "Use at most 60 characters."),
    linkedAccountId: z.uuid({ error: "Choose a bank account." }),
    last4: z
      .string()
      .trim()
      .transform((v) => (v.length === 0 ? null : v))
      .refine((v) => v === null || /^\d{4}$/.test(v), "Enter exactly the last 4 digits."),
  })
  .refine((v) => v.last4 === null || v.type === "debit_card", {
    path: ["last4"],
    message: "Only debit cards have last 4 digits.",
  });

export const archiveSchema = z.object({ id: z.uuid() });
