import { z } from "zod";

/**
 * Environment variable schemas.
 *
 * Pure module (no `process.env` access) so it can be unit tested and shared by
 * the public and server-only env loaders. Validation error messages list
 * variable names only, never values, so secrets are not echoed into logs.
 */

const nonEmpty = (name: string) =>
  z
    .string({ error: `${name} is required` })
    .trim()
    .min(1, `${name} is required`);

const httpUrl = (name: string) =>
  nonEmpty(name).pipe(
    z.url({
      protocol: /^https?$/,
      error: `${name} must be a valid http(s) URL`,
    }),
  );

export const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: httpUrl("NEXT_PUBLIC_SUPABASE_URL"),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: nonEmpty("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  NEXT_PUBLIC_APP_URL: httpUrl("NEXT_PUBLIC_APP_URL"),
});

export const serverEnvSchema = publicEnvSchema.extend({
  SUPABASE_SERVICE_ROLE_KEY: nonEmpty("SUPABASE_SERVICE_ROLE_KEY"),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;
export type ServerEnv = z.infer<typeof serverEnvSchema>;

export type RawEnv = Record<string, string | undefined>;

export class EnvValidationError extends Error {
  constructor(
    scope: "public" | "server",
    public readonly issues: readonly string[],
  ) {
    super(
      `Invalid ${scope} environment configuration:\n` +
        issues.map((issue) => `  - ${issue}`).join("\n") +
        "\nSee .env.example and README.md for setup instructions.",
    );
    this.name = "EnvValidationError";
  }
}

/** Names that must never be exposed via the NEXT_PUBLIC_ prefix. */
const SECRET_MARKERS = ["SERVICE_ROLE", "SECRET", "PRIVATE"] as const;

/**
 * Detects secrets accidentally published with the NEXT_PUBLIC_ prefix, which
 * Next.js would inline into browser bundles.
 */
export function findExposedSecretNames(raw: RawEnv): string[] {
  return Object.keys(raw).filter(
    (key) =>
      key.startsWith("NEXT_PUBLIC_") &&
      SECRET_MARKERS.some((marker) => key.includes(marker)),
  );
}

function formatIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => issue.message);
}

export function parsePublicEnv(raw: RawEnv): PublicEnv {
  const result = publicEnvSchema.safeParse(raw);
  if (!result.success) {
    throw new EnvValidationError("public", formatIssues(result.error));
  }
  return result.data;
}

export function parseServerEnv(raw: RawEnv): ServerEnv {
  const exposed = findExposedSecretNames(raw);
  if (exposed.length > 0) {
    throw new EnvValidationError(
      "server",
      exposed.map(
        (name) =>
          `${name} looks like a secret but uses the browser-exposed NEXT_PUBLIC_ prefix`,
      ),
    );
  }
  const result = serverEnvSchema.safeParse(raw);
  if (!result.success) {
    throw new EnvValidationError("server", formatIssues(result.error));
  }
  return result.data;
}

/**
 * Type guard that also works when the error class is loaded more than once
 * (separate bundles or test module graphs), where `instanceof` fails.
 */
export function isEnvValidationError(error: unknown): error is EnvValidationError {
  return (
    error instanceof EnvValidationError ||
    (error instanceof Error && error.name === "EnvValidationError")
  );
}
