"use client";

import "./globals.css";

import { ErrorState, getErrorDigest } from "@/components/common/error-state";
import { APP_NAME } from "@/config/app";

/**
 * Replaces the root layout when it fails, so it renders its own document.
 * The theme provider is unavailable here; the page follows the OS colour scheme.
 */
export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return (
    <html lang="en-IN">
      <body className="min-h-dvh bg-background text-foreground antialiased">
        <title>{`Error · ${APP_NAME}`}</title>
        <main className="px-4">
          <ErrorState digest={getErrorDigest(error)} onRetry={retry} />
        </main>
      </body>
    </html>
  );
}
