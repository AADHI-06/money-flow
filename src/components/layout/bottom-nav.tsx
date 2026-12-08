import { Plus } from "lucide-react";
import Link from "next/link";

import { type AppRoute, MOBILE_PRIMARY_ROUTES } from "@/config/navigation";

import { NavLink } from "./nav-link";

/** Display order for the phone bar; the quick-add action sits in the middle. */
const ORDER = ["/overview", "/transactions", "add", "/accounts", "/settings"] as const;

/**
 * Compact bottom navigation for phones (below md), with the quick-add
 * action from docs/UI_UX_GUIDELINES.md §2.
 */
export function BottomNav() {
  const byHref = new Map<string, AppRoute>(MOBILE_PRIMARY_ROUTES.map((r) => [r.href, r]));

  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur supports-backdrop-filter:bg-background/80 md:hidden"
    >
      <ul className="flex items-stretch px-2">
        {ORDER.map((key) => {
          if (key === "add") {
            return (
              <li key="add" className="flex flex-1 items-center justify-center">
                <Link
                  href="/transactions/new"
                  aria-label="Add transaction"
                  className="flex size-11 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <Plus className="size-5" aria-hidden />
                </Link>
              </li>
            );
          }
          const route = byHref.get(key);
          if (!route) return null;
          const Icon = route.icon;
          return (
            <li key={route.href} className="flex flex-1">
              <NavLink href={route.href} variant="bottom" className="w-full">
                <Icon aria-hidden />
                <span>{route.shortLabel ?? route.label}</span>
              </NavLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
