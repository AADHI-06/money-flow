import Link from "next/link";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EVENT_LABELS, EVENT_TYPES } from "@/modules/transactions/model";
import type { TransactionFilters as Filters } from "@/modules/transactions/schemas";

import { type AccountOption, type CategoryOption, SELECT_CLASS } from "./options";

/** GET form: filters live in the URL, so they work without JavaScript and can be shared. */
export function TransactionFilters({
  filters,
  accounts,
  categories,
  base = "",
}: {
  filters: Filters;
  accounts: AccountOption[];
  categories: CategoryOption[];
  base?: string;
}) {
  return (
    <form
      method="get"
      action={`${base}/transactions`}
      role="search"
      aria-label="Filter transactions"
      className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6"
    >
      <div className="flex flex-col gap-1.5 lg:col-span-2">
        <Label htmlFor="tx-q">Search</Label>
        <Input
          id="tx-q"
          name="q"
          defaultValue={filters.q}
          placeholder="Description"
          className="h-9"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="tx-type">Type</Label>
        <select
          id="tx-type"
          name="type"
          defaultValue={filters.type ?? ""}
          className={SELECT_CLASS}
        >
          <option value="">All types</option>
          {EVENT_TYPES.map((t) => (
            <option key={t} value={t}>
              {EVENT_LABELS[t]}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="tx-account">Account</Label>
        <select
          id="tx-account"
          name="account"
          defaultValue={filters.account ?? ""}
          className={SELECT_CLASS}
        >
          <option value="">All accounts</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="tx-category">Category</Label>
        <select
          id="tx-category"
          name="category"
          defaultValue={filters.category ?? ""}
          className={SELECT_CLASS}
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:col-span-2 lg:col-span-1">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="tx-from">From</Label>
          <Input
            id="tx-from"
            name="from"
            type="date"
            defaultValue={filters.from}
            className="h-9"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="tx-to">To</Label>
          <Input
            id="tx-to"
            name="to"
            type="date"
            defaultValue={filters.to}
            className="h-9"
          />
        </div>
      </div>
      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-6">
        <Button type="submit" className="h-9">
          Apply filters
        </Button>
        <Link
          href={`${base}/transactions`}
          className={buttonVariants({ variant: "ghost", className: "h-9" })}
        >
          Clear
        </Link>
      </div>
    </form>
  );
}
