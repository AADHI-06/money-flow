"use client";

import { type FormEvent, useRef } from "react";

/**
 * Stable idempotency key for a form's retries. Generated on the first submit
 * (not during render, to keep server and client markup identical) and reused
 * if the user resubmits after an error or a lost response, so the server
 * never creates the same record twice.
 */
export function useIdempotencyKey(fieldName = "idempotencyKey") {
  const keyRef = useRef<string | null>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    keyRef.current ??= crypto.randomUUID();
    const input = event.currentTarget.elements.namedItem(fieldName);
    if (input instanceof HTMLInputElement) input.value = keyRef.current;
  }

  return { onSubmit, fieldName };
}
