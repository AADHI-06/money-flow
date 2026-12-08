import { z } from "zod";

/**
 * Auth input validation. Mirrors supabase/config.toml:
 * minimum_password_length = 10, password_requirements = "letters_digits".
 * bcrypt (used by Supabase Auth) ignores bytes beyond 72, so longer
 * passwords are rejected rather than silently truncated.
 */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 72;

export const emailSchema = z
  .string({ error: "Enter your email address." })
  .trim()
  .toLowerCase()
  .min(1, "Enter your email address.")
  .max(254, "Email address is too long.")
  .pipe(z.email({ error: "Enter a valid email address." }));

export const newPasswordSchema = z
  .string({ error: "Enter a password." })
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters.`)
  .refine((v) => new TextEncoder().encode(v).length <= PASSWORD_MAX_LENGTH, {
    message: `Use at most ${PASSWORD_MAX_LENGTH} bytes.`,
  })
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), {
    message: "Include at least one letter and one number.",
  });

export const displayNameSchema = z
  .string()
  .trim()
  .max(80, "Use at most 80 characters.")
  .transform((v) => (v.length === 0 ? null : v));

export const signInSchema = z.object({
  email: emailSchema,
  // Existing passwords are not re-validated against the current policy.
  password: z
    .string({ error: "Enter your password." })
    .min(1, "Enter your password.")
    .max(1024),
});

export const signUpSchema = z.object({
  displayName: displayNameSchema.optional().default(""),
  email: emailSchema,
  password: newPasswordSchema,
});

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z
  .object({
    password: newPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });

export type FieldErrors = Partial<Record<string, string>>;

/** First error message per field, for form display. */
export function toFieldErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    out[key] ??= issue.message;
  }
  return out;
}
