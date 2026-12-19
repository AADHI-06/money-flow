/**
 * The one Supabase project every database script talks to (ADR 0011).
 *
 * Settings come from .env.local. Before anything runs, the project's
 * fingerprint (the first 8 hex digits of the SHA-256 of its project ref) is
 * printed and compared with the one recorded in scripts/db-project.json, so a
 * script never runs against a project you did not mean. The project ref,
 * keys and connection string are never printed.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

export const ENV_FILE = ".env.local";

/** Project ref from the project's API URL, e.g. https://<ref>.supabase.co. */
export function projectRef(apiUrl) {
  try {
    const host = new URL(apiUrl).hostname;
    return host.endsWith(".supabase.co") ? host.split(".")[0] : null;
  } catch {
    return null;
  }
}

export function fingerprint(ref) {
  return createHash("sha256").update(ref).digest("hex").slice(0, 8);
}

/**
 * Checks everything that can be checked without touching the database.
 * Returns { ok: true, fingerprint } or { ok: false, error }.
 */
export function checkProject({ env, expected }) {
  const ref = projectRef(env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  if (!ref)
    return {
      ok: false,
      error: `NEXT_PUBLIC_SUPABASE_URL is missing or not a Supabase URL in ${ENV_FILE}.`,
    };
  if (!env.SUPABASE_DB_URL)
    return { ok: false, error: `SUPABASE_DB_URL is not set in ${ENV_FILE}.` };
  if (!env.SUPABASE_DB_URL.includes(ref))
    return {
      ok: false,
      error:
        "SUPABASE_DB_URL belongs to a different project than NEXT_PUBLIC_SUPABASE_URL.",
    };
  const fp = fingerprint(ref);
  if (!expected)
    return {
      ok: false,
      error: `No fingerprint is recorded. This project's is ${fp}. After checking it is the intended project, record it in scripts/db-project.json.`,
    };
  if (expected !== fp)
    return {
      ok: false,
      error: `This project's fingerprint (${fp}) is not the one recorded in scripts/db-project.json (${expected}).`,
    };
  return { ok: true, fingerprint: fp };
}

/**
 * Supabase shows the connection string with the raw password. Characters
 * such as "/" or "#" in the password break URL parsing, so percent-encode the
 * password component unless it already looks encoded.
 */
export function normalizeDbUrl(url) {
  const match = url.match(/^(postgres(?:ql)?:\/\/[^:/@]+:)(.*)(@[^@/]+\/.*)$/s);
  if (!match) return url;
  const [, prefix, password, suffix] = match;
  if (/%[0-9A-Fa-f]{2}/.test(password)) return url;
  return `${prefix}${encodeURIComponent(password)}${suffix}`;
}

/**
 * Loads .env.local into process.env and verifies the project, or exits.
 * Returns the argv unchanged and the fingerprint, refusing the old --target/--confirm flags so an
 * old command line cannot be misread.
 */
export function selectProject(argv) {
  const old = argv.find((a) => /^--(target|confirm)(=|$)/.test(a));
  if (old) {
    console.error(
      `${old.split("=")[0]} is no longer used: there is one database, configured in ${ENV_FILE}.`,
    );
    process.exit(1);
  }
  if (!existsSync(ENV_FILE)) {
    console.error(`${ENV_FILE} not found.`);
    process.exit(1);
  }
  process.loadEnvFile(ENV_FILE);
  const { fingerprint: expected } = JSON.parse(
    readFileSync(new URL("./db-project.json", import.meta.url), "utf8"),
  );
  const result = checkProject({ env: process.env, expected });
  if (!result.ok) {
    console.error(result.error);
    process.exit(1);
  }
  console.error(`Database project fingerprint ${result.fingerprint}`);
  return { rest: [...argv], fingerprint: result.fingerprint };
}
