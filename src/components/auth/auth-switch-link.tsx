"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

/**
 * Link between sign-in and sign-up that keeps the `next` destination (for
 * example an invitation link). The destination is re-checked by
 * safeRedirectPath on the server before any redirect.
 */
export function AuthSwitchLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  const next = useSearchParams().get("next");
  const target = next ? `${href}?${new URLSearchParams({ next }).toString()}` : href;
  return (
    <Link
      href={target}
      className="font-medium text-foreground underline-offset-4 hover:underline"
    >
      {children}
    </Link>
  );
}
