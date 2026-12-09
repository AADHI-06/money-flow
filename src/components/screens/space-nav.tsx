import type { WorkspaceScope } from "@/modules/workspaces/scope";

import { SpaceNavLinks } from "./space-nav-links";

/** Section links inside a Duo or Group (overview, ledger, people, settings). */
export function SpaceNav({ scope }: { scope: WorkspaceScope }) {
  const base = scope.base;
  const links = [
    { href: base, label: "Overview" },
    { href: `${base}/accounts`, label: "Accounts" },
    { href: `${base}/transactions`, label: "Transactions" },
    { href: `${base}/balances`, label: "Balances" },
    { href: `${base}/budgets`, label: "Budgets" },
    { href: `${base}/savings`, label: "Savings" },
    { href: `${base}/investments`, label: "Investments" },
    { href: `${base}/analytics`, label: "Analytics" },
    { href: `${base}/imports`, label: "Imports" },
    { href: `${base}/members`, label: "Members" },
    { href: `${base}/settings`, label: "Settings" },
  ];
  return <SpaceNavLinks links={links} label={`${scope.name} sections`} />;
}
