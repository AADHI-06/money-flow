import { type Paise, sumPaise } from "@/lib/money/paise";

/**
 * Account model and frozen balance definitions (docs/FINANCIAL_RULES.md §2).
 * Pure functions: safe to unit test and to use on server or client.
 */
export const ACCOUNT_TYPES = [
  "bank",
  "cash",
  "credit_card",
  "loan",
  "investment",
  "other_asset",
  "other_liability",
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const LIABILITY_TYPES: ReadonlySet<AccountType> = new Set([
  "credit_card",
  "loan",
  "other_liability",
]);

/** Accounts that hold spendable money: the only inputs to available balance. */
export const MONEY_TYPES: ReadonlySet<AccountType> = new Set(["bank", "cash"]);

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  bank: "Bank account",
  cash: "Cash in hand",
  credit_card: "Credit card",
  loan: "Loan",
  investment: "Investment",
  other_asset: "Other asset",
  other_liability: "Other liability",
};

export const ACCOUNT_TYPE_DESCRIPTIONS: Record<AccountType, string> = {
  bank: "Savings or current account. Link UPI and debit cards to it.",
  cash: "Physical cash you hold.",
  credit_card: "Outstanding amount you owe on the card.",
  loan: "Outstanding loan principal you owe.",
  investment: "Value held in investments, tracked manually.",
  other_asset: "Anything else you own, e.g. a stored-value wallet.",
  other_liability: "Anything else you owe.",
};

export function isLiability(type: AccountType): boolean {
  return LIABILITY_TYPES.has(type);
}

export interface AccountBalance {
  type: AccountType;
  /** Natural-sign balance: money held for assets, amount owed for liabilities. */
  balancePaise: Paise;
}

export interface BalanceSummary {
  /** Bank + cash. Excludes investments, credit limits and liabilities. */
  availableBalance: Paise;
  bank: Paise;
  cash: Paise;
  investments: Paise;
  otherAssets: Paise;
  liabilities: Paise;
  /** Bank + cash + investments + other assets − liabilities. */
  netWorth: Paise;
}

export function summarizeBalances(accounts: readonly AccountBalance[]): BalanceSummary {
  const total = (pred: (t: AccountType) => boolean) =>
    sumPaise(accounts.filter((a) => pred(a.type)).map((a) => a.balancePaise));

  const bank = total((t) => t === "bank");
  const cash = total((t) => t === "cash");
  const investments = total((t) => t === "investment");
  const otherAssets = total((t) => t === "other_asset");
  const liabilities = total(isLiability);

  return {
    availableBalance: bank + cash,
    bank,
    cash,
    investments,
    otherAssets,
    liabilities,
    netWorth: bank + cash + investments + otherAssets - liabilities,
  };
}
