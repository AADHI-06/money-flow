import { z } from "zod";

import { parseRupees } from "@/lib/money/paise";
import {
  allocateSplit,
  MAX_SPLIT_PARTICIPANTS,
  parsePercent,
  SPLIT_METHODS,
  type SplitInput,
  type SplitMethod,
  type SplitShare,
} from "@/lib/money/splits";
import { amount, common, optionalUuid, uuid } from "@/modules/transactions/schemas";

/*
 * Split expense and settlement input (ADR 0006). The database computes the
 * shares again and is authoritative; validating here gives field-level
 * messages and matches the preview the user saw.
 */

export const splitExpenseSchema = z.object({
  amount: amount("an amount"),
  date: common.date,
  description: common.description,
  categoryId: optionalUuid,
  payerId: optionalUuid,
  sourceAccountId: optionalUuid,
  method: z.enum(SPLIT_METHODS, { error: "Choose how to split it." }),
  idempotencyKey: common.idempotencyKey,
});

export type SplitExpenseInput = z.output<typeof splitExpenseSchema>;

/** Form field holding one participant's input (exact ₹, percent or share). */
export const valueField = (memberId: string) => `value_${memberId}`;

const WEIGHT = /^\d{1,4}$/;

/**
 * Reads the ticked participants and their inputs from the form and parses
 * them for the chosen method. Returns the participant list for the database
 * (values as integer strings) and the computed shares.
 */
export function parseParticipants(
  formData: FormData,
  method: SplitMethod,
  totalPaise: bigint,
):
  | {
      ok: true;
      shares: SplitShare[];
      rpc: { member_id: string; value?: string }[];
    }
  | { ok: false; error: string } {
  const ids = [
    ...new Set(
      formData
        .getAll("participant")
        .filter((v): v is string => typeof v === "string")
        .map((v) => v.trim().toLowerCase()),
    ),
  ];
  if (ids.length === 0) return { ok: false, error: "Choose who shares this expense." };
  if (ids.length > MAX_SPLIT_PARTICIPANTS)
    return { ok: false, error: `Choose at most ${MAX_SPLIT_PARTICIPANTS} people.` };
  if (ids.some((id) => !z.uuid().safeParse(id).success))
    return { ok: false, error: "Invalid selection." };

  const inputs: SplitInput[] = [];
  for (const id of ids) {
    if (method === "equal") {
      inputs.push({ memberId: id });
      continue;
    }
    const raw = String(formData.get(valueField(id)) ?? "").trim();
    let value: bigint | null = null;
    if (method === "exact") {
      const parsed = parseRupees(raw);
      value = parsed.ok ? parsed.paise : null;
    } else if (method === "percentage") {
      value = parsePercent(raw);
    } else if (WEIGHT.test(raw)) {
      value = BigInt(raw);
    }
    if (value === null) {
      return {
        ok: false,
        error:
          method === "exact"
            ? "Enter an amount for everyone in the split."
            : method === "percentage"
              ? "Enter a percentage (up to 2 decimals) for everyone in the split."
              : "Enter a whole-number share for everyone in the split.",
      };
    }
    inputs.push({ memberId: id, value });
  }

  const result = allocateSplit(totalPaise, method, inputs);
  if (!result.ok) return result;
  return {
    ok: true,
    shares: result.shares,
    rpc: inputs.map((p) => ({
      member_id: p.memberId,
      ...(p.value === undefined ? {} : { value: p.value.toString() }),
    })),
  };
}

export const settlementSchema = z
  .object({
    fromId: uuid("Choose who paid."),
    toId: uuid("Choose who was paid."),
    amount: amount("an amount"),
    date: common.date,
    note: common.description,
    personalAccountId: optionalUuid,
    idempotencyKey: common.idempotencyKey,
  })
  .refine((v) => v.fromId !== v.toId, {
    path: ["toId"],
    message: "Choose two different people.",
  });

export const linkSettlementSchema = z.object({
  settlementId: uuid("Something went wrong. Please reload the page."),
  accountId: uuid("Choose one of your accounts."),
  idempotencyKey: common.idempotencyKey,
});

export const reverseSettlementSchema = z.object({
  settlementId: uuid("Something went wrong. Please reload the page."),
  reason: z
    .string()
    .trim()
    .min(1, "Give a reason.")
    .max(200, "Use at most 200 characters."),
});
