import { Compass } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { Brand } from "@/components/layout/brand";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-14 items-center border-b px-4 lg:px-8">
        <Brand />
      </header>
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Compass className="size-6" aria-hidden />
        </span>
        <div className="flex flex-col gap-1">
          <h1 className="font-heading text-xl font-semibold">Page not found</h1>
          <p className="max-w-sm text-sm text-muted-foreground">
            The page you are looking for does not exist or you do not have access to it.
          </p>
        </div>
        <Button render={<Link href="/overview" />} nativeButton={false}>
          Go to overview
        </Button>
      </main>
    </div>
  );
}
