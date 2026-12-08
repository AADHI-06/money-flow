import type { AccountType } from "@/modules/accounts/model";

/** Journal event types (mirrors public.journal_event_type). */
export const EVENT_TYPES = [
  "opening_balance",
  "income",
  "expense",
  "transfer",
  "credit_card_purchase",
  "credit_card_payment",
  "loan_disbursement",
  "loan_repayment",
  "investment_purchase",
  "investment_sale",
  "adjustment",
  "reversal",
  "refund",
  "contribution",
  "expense_for_shared",
  "settlement",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const EVENT_LABELS: Record<EventType, string> = {
  opening_balance: "Opening balance",
  income: "Income",
  expense: "Expense",
  transfer: "Transfer",
  credit_card_purchase: "Card purchase",
  credit_card_payment: "Card bill payment",
  loan_disbursement: "Loan received",
  loan_repayment: "Loan repayment",
  investment_purchase: "Investment purchase",
  investment_sale: "Investment sale",
  adjustment: "Adjustment",
  reversal: "Reversal",
  refund: "Refund",
  contribution: "Contribution",
  expense_for_shared: "Paid for a shared space",
  settlement: "Settlement",
};

/**
 * How an event affects income/expense reporting. Never inferred from
 * colour alone in the UI: always paired with a label and sign.
 * - "income": recognized income
 * - "expense": recognized expense
 * - "refund": reduces expense
 * - "movement": moves value between your own accounts (not income/expense)
 *   or funds a shared pool (a contribution is funding, never income/expense)
 * - "correction": opening balance, adjustment or reversal
 */
export type EventEffect = "income" | "expense" | "refund" | "movement" | "correction";

export const EVENT_EFFECT: Record<EventType, EventEffect> = {
  opening_balance: "correction",
  income: "income",
  expense: "expense",
  transfer: "movement",
  credit_card_purchase: "expense",
  credit_card_payment: "movement",
  loan_disbursement: "movement",
  loan_repayment: "movement",
  investment_purchase: "movement",
  investment_sale: "movement",
  adjustment: "correction",
  reversal: "correction",
  refund: "refund",
  contribution: "movement",
  // Your share is reported in the shared space; this side only moves money.
  expense_for_shared: "movement",
  settlement: "movement",
};

/** Sign shown next to the amount in lists (text, not just colour). */
export function amountSign(event: EventType): "+" | "−" | "" {
  const effect = EVENT_EFFECT[event];
  if (effect === "income" || effect === "refund") return "+";
  if (effect === "expense") return "−";
  return "";
}

export function canRefund(event: EventType, status: "posted" | "reversed"): boolean {
  return status === "posted" && (event === "expense" || event === "credit_card_purchase");
}

export function canReverse(
  event: EventType,
  status: "posted" | "reversed",
  hasActiveRefunds: boolean,
): boolean {
  // Contributions are reversed as a pair by reverse_contribution (ADR 0005).
  return (
    status === "posted" &&
    event !== "reversal" &&
    event !== "contribution" &&
    // Split expenses reverse with their Personal side (ADR 0006).
    event !== "expense_for_shared" &&
    !hasActiveRefunds
  );
}

/** Entry kinds offered in the "Add transaction" form. */
export const ENTRY_TYPES = [
  "expense",
  "income",
  "transfer",
  "card_payment",
  "loan_disbursement",
  "loan_repayment",
  "investment_purchase",
  "investment_sale",
] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

export const ENTRY_LABELS: Record<EntryType, string> = {
  expense: "Expense",
  income: "Income",
  transfer: "Transfer",
  card_payment: "Pay card bill",
  loan_disbursement: "Loan received",
  loan_repayment: "Repay loan",
  investment_purchase: "Buy investment",
  investment_sale: "Sell investment",
};

const MONEY: AccountType[] = ["bank", "cash", "other_asset"];

/**
 * Which account types each form field accepts, per entry type. Mirrors the
 * database functions, which enforce the same rules authoritatively.
 */
export const ENTRY_ACCOUNTS: Record<
  EntryType,
  {
    from: { label: string; types: AccountType[] };
    to?: { label: string; types: AccountType[] };
  }
> = {
  expense: { from: { label: "Paid from", types: [...MONEY, "credit_card"] } },
  income: { from: { label: "Received into", types: MONEY } },
  transfer: {
    from: { label: "From", types: MONEY },
    to: { label: "To", types: MONEY },
  },
  card_payment: {
    from: { label: "Paid from", types: MONEY },
    to: { label: "Credit card", types: ["credit_card"] },
  },
  loan_disbursement: {
    from: { label: "Loan", types: ["loan"] },
    to: { label: "Received into", types: MONEY },
  },
  loan_repayment: {
    from: { label: "Paid from", types: MONEY },
    to: { label: "Loan", types: ["loan"] },
  },
  investment_purchase: {
    from: { label: "Paid from", types: MONEY },
    to: { label: "Investment", types: ["investment"] },
  },
  investment_sale: {
    from: { label: "Investment", types: ["investment"] },
    to: { label: "Received into", types: MONEY },
  },
};

export const ENTRY_HELP: Record<EntryType, string> = {
  expense:
    "Money spent. Paying by UPI or debit card reduces the linked bank account. A credit card purchase increases what you owe.",
  income: "Money earned, such as salary or interest.",
  transfer: "Moving your own money between accounts. Not income or expense.",
  card_payment:
    "Paying your credit card bill. Reduces what you owe; not counted as a second expense.",
  loan_disbursement: "Loan money received. Increases what you owe; not income.",
  loan_repayment: "Principal reduces the loan. Interest and fees are expenses.",
  investment_purchase:
    "Moves money into an investment; not an expense. Fees are expenses.",
  investment_sale:
    "Cost basis leaves the investment; the difference is a realized gain or loss.",
};
