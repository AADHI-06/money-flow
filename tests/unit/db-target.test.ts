import { describe, expect, it } from "vitest";

import {
  checkTarget,
  fingerprint,
  parseTargetArgs,
  projectRef,
} from "../../scripts/db-target.mjs";

/** ADR 0010 §2: scripts only touch the database they were explicitly pointed at. */
const REF = "abcdefghijklmnopqrst";
const FP = fingerprint(REF);
const env = {
  NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co`,
  SUPABASE_DB_URL: `postgresql://postgres.${REF}:secret@pooler.example:5432/postgres`,
};
const expected = { dev: "00000000", staging: FP, prod: FP };

describe("database targets", () => {
  it("parses --target and --confirm in either form, keeping other arguments", () => {
    expect(parseTargetArgs(["push", "--target", "staging", "--dry-run"])).toEqual({
      target: "staging",
      confirm: undefined,
      rest: ["push", "--dry-run"],
    });
    expect(parseTargetArgs(["--target=prod", "--confirm=prod", "--yes"])).toEqual({
      target: "prod",
      confirm: "prod",
      rest: ["--yes"],
    });
  });

  it("reads the project ref only from a Supabase API URL", () => {
    expect(projectRef(`https://${REF}.supabase.co`)).toBe(REF);
    expect(projectRef("http://127.0.0.1:54321")).toBeNull();
    expect(projectRef("not a url")).toBeNull();
    expect(FP).toMatch(/^[0-9a-f]{8}$/);
  });

  it("requires a known target and production confirmation", () => {
    const run = (o: Partial<Parameters<typeof checkTarget>[0]>) =>
      checkTarget({ target: "staging", env, expected, allowProd: true, ...o });
    expect(run({})).toEqual({ ok: true, fingerprint: FP });
    expect(run({ target: undefined })).toMatchObject({
      ok: false,
      error: /Choose a target/,
    });
    expect(run({ target: "production" })).toMatchObject({ ok: false });
    expect(run({ target: "prod" })).toMatchObject({ error: /--confirm prod/ });
    expect(run({ target: "prod", confirm: "prod" })).toMatchObject({ ok: true });
    expect(run({ target: "prod", confirm: "prod", allowProd: false })).toMatchObject({
      error: /never runs against production/,
    });
  });

  it("refuses mismatched or unrecorded projects without revealing secrets", () => {
    const other = {
      ...env,
      SUPABASE_DB_URL: "postgresql://postgres.zzzz:pw@h:5432/postgres",
    };
    const mismatch = checkTarget({
      target: "staging",
      env: other,
      expected,
      allowProd: true,
    });
    expect(mismatch).toMatchObject({ ok: false, error: /different project/ });
    const wrongFp = checkTarget({ target: "dev", env, expected, allowProd: true });
    expect(wrongFp).toMatchObject({ ok: false, error: /not the one recorded for dev/ });
    const unrecorded = checkTarget({
      target: "staging",
      env,
      expected: { ...expected, staging: null },
      allowProd: true,
    });
    expect(unrecorded).toMatchObject({ ok: false, error: new RegExp(FP) });
    for (const r of [mismatch, wrongFp, unrecorded]) {
      expect(JSON.stringify(r)).not.toContain(REF);
      expect(JSON.stringify(r)).not.toContain("secret");
    }
  });
});
