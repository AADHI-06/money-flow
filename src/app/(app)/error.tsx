"use client";

import { useEffect } from "react";

import { ErrorState, getErrorDigest } from "@/components/common/error-state";

export default function AppError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const digest = getErrorDigest(error);

  useEffect(() => {
    // Log only the digest; full error details stay in server logs.
    console.error("Route error", digest ?? "(client error)");
  }, [digest]);

  return <ErrorState digest={digest} onRetry={retry} />;
}
