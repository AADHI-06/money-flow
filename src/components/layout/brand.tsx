import { Wallet } from "lucide-react";
import Link from "next/link";

import { APP_NAME } from "@/config/app";

export function Brand() {
  return (
    <Link
      href="/overview"
      className="flex items-center gap-2 rounded-lg font-heading text-base font-semibold tracking-tight outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
        <Wallet className="size-4" aria-hidden />
      </span>
      {APP_NAME}
    </Link>
  );
}
