import { z } from "zod";

import { parseRupees, type Paise } from "@/lib/money/paise";
import { type MicroUnits, parseUnits } from "@/lib/money/units";
import { amount, common } from "@/modules/transactions/schemas";

/* Holding form input (ADR 0009 §1). The database checks it all again. */

export const ASSET_CLASSES = [
  "shares",
  "mutual_fund",
  "etf",
  "bond",
  "fixed_deposit",
  "ppf",
  "epf",
  "nps",
  "gold",
  "other",
] as const;
export type AssetClass = (typeof ASSET_CLASSES)[number];

export const ASSET_CLASS_LABELS: Record<AssetClass, string> = {
  shares: "Shares",
  mutual_fund: "Mutual fund",
  etf: "ETF",
  bond: "Bond",
  fixed_deposit: "Fixed deposit",
  ppf: "PPF",
  epf: "EPF",
  nps: "NPS",
  gold: "Gold",
  other: "Other",
};

const holdingId = z.uuid({ error: "Please reload the page and try again." });

const name = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(80, "Use at most 80 characters.");

const assetClass = z.enum(ASSET_CLASSES, { error: "Choose an asset class." });

const units = (options: { allowNegative?: boolean } = {}) =>
  z.string().transform((value, ctx): MicroUnits => {
    const parsed = parseUnits(value, options);
    if (!parsed.ok) {
      ctx.addIssue({ code: "custom", message: parsed.error });
      return z.NEVER;
    }
    return parsed.micro;
  });

/** A field that may be zero but not left empty. */
const required = (message: string) => z.string().trim().min(1, message);

/** Optional fees: empty means none. */
const fees = z.string().transform((value, ctx): Paise => {
  if (value.trim() === "") return 0n;
  const parsed = parseRupees(value, { allowZero: true });
  if (!parsed.ok) {
    ctx.addIssue({ code: "custom", message: parsed.error.replace("an amount", "fees") });
    return z.NEVER;
  }
  return parsed.paise;
});

export const createHoldingSchema = z.object({
  accountId: z.uuid({ error: "Choose the investment account it is held in." }),
  name,
  assetClass,
  idempotencyKey: common.idempotencyKey,
});

export const updateHoldingSchema = z.object({ holdingId, name, assetClass });

export const archiveHoldingSchema = z.object({ holdingId });

export const buySchema = z.object({
  holdingId,
  fromAccountId: z.uuid({ error: "Choose the account you paid from." }),
  units: units(),
  amount: amount("the amount invested"),
  fees,
  date: common.date,
  note: common.description,
  idempotencyKey: common.idempotencyKey,
});

export const sellSchema = z.object({
  holdingId,
  toAccountId: z.uuid({ error: "Choose the account the money went to." }),
  units: units(),
  proceeds: required("Enter the amount received.").pipe(
    amount("the amount received", { allowZero: true }),
  ),
  date: common.date,
  note: common.description,
  idempotencyKey: common.idempotencyKey,
});

export const INCOME_TYPES = ["dividend", "interest"] as const;

export const incomeSchema = z.object({
  holdingId,
  toAccountId: z.uuid({ error: "Choose the account it was paid into." }),
  incomeType: z.enum(INCOME_TYPES, { error: "Choose dividend or interest." }),
  amount: amount("an amount"),
  date: common.date,
  note: common.description,
  idempotencyKey: common.idempotencyKey,
});

export const adjustSchema = z.object({
  holdingId,
  unitsChange: units({ allowNegative: true }),
  date: common.date,
  reason: z
    .string()
    .trim()
    .min(1, "Say why the units changed.")
    .max(200, "Use at most 200 characters."),
  idempotencyKey: common.idempotencyKey,
});

/**
 * A valuation is entered as the total value, or as a price per unit (the
 * value is then units × price, rounded half up to the paisa).
 */
export const valuationSchema = z.object({
  holdingId,
  mode: z.enum(["total", "price"], { error: "Choose how to enter the value." }),
  value: required("Enter a value.").pipe(amount("a value", { allowZero: true })),
  date: common.date,
  idempotencyKey: common.idempotencyKey,
});
