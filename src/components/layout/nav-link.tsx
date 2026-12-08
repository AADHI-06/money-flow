"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, Suspense } from "react";

import { isRouteActive } from "@/config/navigation";
import { cn } from "@/lib/utils";

interface NavLinkProps {
  href: string;
  children: ReactNode;
  variant?: "sidebar" | "bottom";
  className?: string;
}

function linkClass(variant: "sidebar" | "bottom", className?: string) {
  return cn(
    "outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
    variant === "sidebar" &&
      "flex h-9 items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-active:bg-sidebar-accent data-active:text-sidebar-accent-foreground [&_svg]:size-4 [&_svg]:shrink-0",
    variant === "bottom" &&
      "flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-lg text-[0.6875rem] font-medium text-muted-foreground transition-colors hover:text-foreground data-active:text-foreground [&_svg]:size-5",
    className,
  );
}

function ActiveNavLink({ href, children, variant = "sidebar", className }: NavLinkProps) {
  const pathname = usePathname();
  const active = isRouteActive(pathname, href);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      data-active={active || undefined}
      className={linkClass(variant, className)}
    >
      {children}
    </Link>
  );
}

/**
 * Navigation link with active-route styling. Icons are rendered by the
 * (server) parent and passed as children, because component references
 * cannot cross the server/client boundary.
 *
 * Cache Components: on routes with request-time params (e.g.
 * /transactions/[id]) the pathname is unknown while prerendering, so the
 * active-state reader sits behind Suspense; the fallback is the same link
 * without highlighting, keeping the layout in the static shell.
 */
export function NavLink(props: NavLinkProps) {
  const { href, children, variant = "sidebar", className } = props;
  return (
    <Suspense
      fallback={
        <Link href={href} className={linkClass(variant, className)}>
          {children}
        </Link>
      }
    >
      <ActiveNavLink {...props} />
    </Suspense>
  );
}
