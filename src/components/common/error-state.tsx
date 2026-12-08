"use client";

import { CircleAlert, RotateCcw } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

interface ErrorStateProps {
  /** Server-generated hash that matches server logs; contains no sensitive data. */
  digest?: string;
  onRetry: () => void;
}

/**
 * Generic error UI. Deliberately never renders `error.message`: messages can
 * contain financial or identifying details (docs/SECURITY.md §8).
 */
export function ErrorState({ digest, onRetry }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center"
    >
      <span className="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <CircleAlert className="size-6" aria-hidden />
      </span>
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-xl font-semibold">Something went wrong</h1>
        <p className="text-sm text-muted-foreground">
          This page could not be loaded. No changes were made. Try again, or return to the
          overview.
        </p>
        {digest ? (
          <p className="pt-2 font-mono text-xs text-muted-foreground">
            Reference: {digest}
          </p>
        ) : null}
      </div>
      <div className="flex gap-2">
        <Button onClick={onRetry}>
          <RotateCcw aria-hidden />
          Try again
        </Button>
        <Button variant="outline" render={<Link href="/overview" />} nativeButton={false}>
          Go to overview
        </Button>
      </div>
    </div>
  );
}

export function getErrorDigest(error: unknown): string | undefined {
  if (error instanceof Error && "digest" in error && typeof error.digest === "string") {
    return error.digest;
  }
  return undefined;
}
