import type { AccountType } from "@/modules/accounts/model";

export interface AccountOption {
  id: string;
  name: string;
  type: AccountType;
}

export interface InstrumentOption {
  id: string;
  label: string;
  type: "upi" | "debit_card" | "other";
  last4: string | null;
  linkedAccountId: string;
}

export interface CategoryOption {
  id: string;
  name: string;
  kind: "income" | "expense";
  parentId: string | null;
}

/** Top-level categories followed by their subcategories, for <select>s. */
export function orderedCategoryOptions(
  categories: CategoryOption[],
  kind: "income" | "expense",
): { id: string; label: string }[] {
  const ofKind = categories.filter((c) => c.kind === kind);
  const top = ofKind.filter((c) => c.parentId === null);
  const out: { id: string; label: string }[] = [];
  for (const parent of top) {
    out.push({ id: parent.id, label: parent.name });
    for (const child of ofKind.filter((c) => c.parentId === parent.id)) {
      out.push({ id: child.id, label: `${parent.name} › ${child.name}` });
    }
  }
  return out;
}

export const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30";
