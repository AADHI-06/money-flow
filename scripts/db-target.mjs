/**
 * Database target selection for every script that talks to a hosted
 * Supabase database (ADR 0010 §2).
 *
 *   --target dev       reads .env.local
 *   --target staging   reads .env.staging.local
 *   --target prod      reads .env.production.local, and also needs --confirm prod
 *
 * Before anything runs, the project's fingerprint (the first 8 hex digits
 * of the SHA-256 of its project ref) is printed and compared with the one
 * recorded for that target in scripts/db-targets.json. The project ref,
 * keys and connection string are never printed.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

export const TARGETS = {
  dev: ".env.local",
  staging: ".env.staging.local",
  prod: ".env.production.local",
};

/** Splits `--target X` / `--target=X` and `--confirm X` out of argv. */
export function parseTargetArgs(argv) {
  const rest = [];
  let target;
  let confirm;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const take = (name) => {
      if (a === `--${name}`) return argv[++i];
      if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
      return undefined;
    };
    const t = take("target");
    if (t !== undefined) {
      target = t;
      continue;
    }
    const c = take("confirm");
    if (c !== undefined) {
      confirm = c;
      continue;
    }
    rest.push(a);
  }
  return { target, confirm, rest };
}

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
export function checkTarget({ target, confirm, env, expected, allowProd }) {
  if (!target || !Object.hasOwn(TARGETS, target))
    return {
      ok: false,
      error: "Choose a target: --target dev, --target staging or --target prod.",
    };
  if (target === "prod" && !allowProd)
    return { ok: false, error: "This script never runs against production." };
  if (target === "prod" && confirm !== "prod")
    return { ok: false, error: "Production needs --confirm prod as well." };
  const ref = projectRef(env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  if (!ref)
    return {
      ok: false,
      error: `NEXT_PUBLIC_SUPABASE_URL is missing or not a Supabase URL in ${TARGETS[target]}.`,
    };
  if (!env.SUPABASE_DB_URL)
    return { ok: false, error: `SUPABASE_DB_URL is not set in ${TARGETS[target]}.` };
  if (!env.SUPABASE_DB_URL.includes(ref))
    return {
      ok: false,
      error:
        "SUPABASE_DB_URL belongs to a different project than NEXT_PUBLIC_SUPABASE_URL.",
    };
  const fp = fingerprint(ref);
  const want = expected?.[target];
  if (!want)
    return {
      ok: false,
      error: `No fingerprint is recorded for ${target}. This project's is ${fp}. After checking it is the intended project, record it in scripts/db-targets.json.`,
    };
  if (want !== fp)
    return {
      ok: false,
      error: `This project's fingerprint (${fp}) is not the one recorded for ${target} (${want}).`,
    };
  return { ok: true, fingerprint: fp };
}

/**
 * Loads the target's env file into process.env and verifies the target, or
 * exits. Returns the remaining argv and the target name.
 */
export function selectTarget(argv, { allowProd = true } = {}) {
  const { target, confirm, rest } = parseTargetArgs(argv);
  const file = target && Object.hasOwn(TARGETS, target) ? TARGETS[target] : null;
  if (file) {
    if (!existsSync(file)) {
      console.error(`${file} not found.`);
      process.exit(1);
    }
    process.loadEnvFile(file);
  }
  const expected = JSON.parse(
    readFileSync(new URL("./db-targets.json", import.meta.url), "utf8"),
  );
  const result = checkTarget({ target, confirm, env: process.env, expected, allowProd });
  if (!result.ok) {
    console.error(result.error);
    process.exit(1);
  }
  console.error(`Target: ${target} (project fingerprint ${result.fingerprint})`);
  return { target, rest };
}
