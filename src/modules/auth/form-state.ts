import type { FieldErrors } from "./schemas";

/**
 * Result returned by auth/profile server actions to `useActionState`.
 * `values` echoes back non-sensitive fields (never passwords) so the form
 * can keep them after React resets it.
 */
export type FormState =
  | { status: "idle" }
  | { status: "success"; message: string }
  | {
      status: "error";
      message?: string;
      fieldErrors?: FieldErrors;
      values?: Record<string, string>;
    };

export const IDLE: FormState = { status: "idle" };

export function formError(
  message?: string,
  fieldErrors?: FieldErrors,
  values?: Record<string, string>,
): FormState {
  return { status: "error", message, fieldErrors, values };
}

export function formSuccess(message: string): FormState {
  return { status: "success", message };
}
