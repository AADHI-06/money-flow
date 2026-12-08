import { z } from "zod";

import { type Paise, parseRupees } from "@/lib/money/paise";

import { ENTRY_TYPES, type EntryType, EVENT_TYPES } from "./model";

export const uuid = (message: string) => z.uuid({ error: message });

export const optionalUuid = z
  .string()
  .trim()
  .transform((v) => (v.length === 0 ? null : v))
  .refine((v) => v === null || z.uuid().safeParse(v).success, "Invalid selection.");

function isoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return false;
  const max = new Date();
  max.setUTCDate(max.getUTCDate() + 366);
  return value >= "1900-01-01" && d <= max;
}

export const amount = (label: string, options: { allowZero?: boolean } = {}) =>
  z.string().transform((value, ctx): Paise => {
    const trimmed = value.trim();
    if (options.allowZero && trimmed === "") return 0n;
    const parsed = parseRupees(trimmed, options);
    if (!parsed.ok) {
      ctx.addIssue({ code: "custom", message: parsed.error.replace("an amount", label) });
      return z.NEVER;
    }
    return parsed.paise;
  });

export const common = {
  date: z.string().refine(isoDate, "Enter a valid date."),
  description: z
    .string()
    .trim()
    .max(200, "Use at most 200 characters.")
    .transform((v) => (v.length === 0 ? null : v)),
  idempotencyKey: uuid("Please reload the page and try again."),
};

/**
 * Validated "Add transaction" input. Field names are shared across types:
 * `accountId` is the source (or only) account, `toAccountId` the other side.
 */
export const transactionEntrySchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("expense"),
    accountId: uuid("Choose an account."),
    amount: amount("an amount"),
    categoryId: optionalUuid,
    instrumentId: optionalUuid,
    ...common,
  }),
  z.object({
    type: z.literal("income"),
    accountId: uuid("Choose an account."),
    amount: amount("an amount"),
    categoryId: optionalUuid,
    ...common,
  }),
  z
    .object({
      type: z.literal("transfer"),
      accountId: uuid("Choose an account."),
      toAccountId: uuid("Choose an account."),
      amount: amount("an amount"),
      ...common,
    })
    .refine((v) => v.accountId !== v.toAccountId, {
      path: ["toAccountId"],
      message: "Choose a different account.",
    }),
  z.object({
    type: z.literal("card_payment"),
    accountId: uuid("Choose an account."),
    toAccountId: uuid("Choose a credit card."),
    amount: amount("an amount"),
    ...common,
  }),
  z.object({
    type: z.literal("loan_disbursement"),
    accountId: uuid("Choose a loan."),
    toAccountId: uuid("Choose an account."),
    amount: amount("an amount"),
    ...common,
  }),
  z
    .object({
      type: z.literal("loan_repayment"),
      accountId: uuid("Choose an account."),
      toAccountId: uuid("Choose a loan."),
      principal: amount("a principal amount", { allowZero: true }),
      interest: amount("an interest amount", { allowZero: true }),
      fees: amount("a fees amount", { allowZero: true }),
      ...common,
    })
    .refine((v) => v.principal + v.interest + v.fees > 0n, {
      path: ["principal"],
      message: "Enter the principal, interest or fees paid.",
    }),
  z.object({
    type: z.literal("investment_purchase"),
    accountId: uuid("Choose an account."),
    toAccountId: uuid("Choose an investment account."),
    amount: amount("an amount"),
    fees: amount("a fees amount", { allowZero: true }),
    ...common,
  }),
  z.object({
    type: z.literal("investment_sale"),
    accountId: uuid("Choose an investment account."),
    toAccountId: uuid("Choose an account."),
    proceeds: amount("the proceeds", { allowZero: true }),
    costBasis: amount("the cost basis"),
    ...common,
  }),
]);

export type TransactionEntry = z.output<typeof transactionEntrySchema>;

export function isEntryType(value: unknown): value is EntryType {
  return typeof value === "string" && (ENTRY_TYPES as readonly string[]).includes(value);
}

export const refundSchema = z.object({
  journalId: uuid("Invalid transaction."),
  amount: amount("an amount"),
  date: common.date,
  idempotencyKey: common.idempotencyKey,
});

export const reverseSchema = z.object({
  journalId: uuid("Invalid transaction."),
  reason: z
    .string()
    .trim()
    .min(1, "Enter a reason for the reversal.")
    .max(200, "Use at most 200 characters."),
  idempotencyKey: common.idempotencyKey,
});

export const categorySchema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(60, "Use at most 60 characters."),
  kind: z.enum(["income", "expense"], { error: "Choose income or expense." }),
  parentId: optionalUuid,
});

export const PAGE_SIZE = 25;

/** Transaction list filters from URL search params. Invalid values are dropped. */
export const transactionFiltersSchema = z.object({
  q: z
    .string()
    .trim()
    .max(100)
    .optional()
    .catch(undefined)
    .transform((v) => (v ? v : undefined)),
  type: z.enum(EVENT_TYPES).optional().catch(undefined),
  account: z.uuid().optional().catch(undefined),
  category: z.uuid().optional().catch(undefined),
  from: z.string().refine(isoDate).optional().catch(undefined),
  to: z.string().refine(isoDate).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).optional().catch(undefined),
});

export type TransactionFilters = z.output<typeof transactionFiltersSchema>;

/** Picks the first value of each param (Next.js gives string | string[]). */
export function parseTransactionFilters(
  params: Record<string, string | string[] | undefined>,
): TransactionFilters {
  const flat: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(params)) flat[k] = Array.isArray(v) ? v[0] : v;
  return transactionFiltersSchema.parse(flat);
}

/** Escapes LIKE wildcards so user search text is matched literally. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * A member's contribution into a pooled shared account (ADR 0005 §5). With a
 * source account the money also leaves the contributor's Personal account;
 * without one only the shared side is recorded (e.g. cash handed over).
 */
export const contributionSchema = z.object({
  poolAccountId: uuid("Choose the shared account."),
  amount: amount("an amount"),
  date: common.date,
  description: common.description,
  sourceAccountId: optionalUuid,
  contributorId: optionalUuid,
  idempotencyKey: common.idempotencyKey,
});
