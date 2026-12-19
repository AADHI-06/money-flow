import { describe, expect, it } from "vitest";

import {
  checkProject,
  fingerprint,
  normalizeDbUrl,
  projectRef,
} from "../../scripts/db-project.mjs";

/** ADR 0011: scripts only touch the one recorded database project. */
const REF = "abcdefghijklmnopqrst";
const FP = fingerprint(REF);
const env = {
  NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co`,
  SUPABASE_DB_URL: `postgresql://postgres.${REF}:secret@pooler.example:5432/postgres`,
};

describe("database project", () => {
  it("reads the project ref only from a Supabase API URL", () => {
    expect(projectRef(`https://${REF}.supabase.co`)).toBe(REF);
    expect(projectRef("http://127.0.0.1:54321")).toBeNull();
    expect(projectRef("not a url")).toBeNull();
    expect(FP).toMatch(/^[0-9a-f]{8}$/);
  });

  it("accepts only the recorded project", () => {
    expect(checkProject({ env, expected: FP })).toEqual({ ok: true, fingerprint: FP });
    expect(checkProject({ env, expected: "00000000" })).toMatchObject({
      ok: false,
      error: /not the one recorded/,
    });
    expect(checkProject({ env: {}, expected: FP })).toMatchObject({
      ok: false,
      error: /NEXT_PUBLIC_SUPABASE_URL/,
    });
  });

  it("refuses mismatched or unrecorded projects without revealing secrets", () => {
    const other = {
      ...env,
      SUPABASE_DB_URL: "postgresql://postgres.zzzz:pw@h:5432/postgres",
    };
    const mismatch = checkProject({ env: other, expected: FP });
    expect(mismatch).toMatchObject({ ok: false, error: /different project/ });
    const unrecorded = checkProject({ env, expected: null });
    expect(unrecorded).toMatchObject({ ok: false, error: new RegExp(FP) });
    for (const r of [mismatch, unrecorded]) {
      expect(JSON.stringify(r)).not.toContain(REF);
      expect(JSON.stringify(r)).not.toContain("secret");
    }
  });

  it("percent-encodes a raw password once", () => {
    expect(normalizeDbUrl("postgresql://u:p/w#x@h:5432/postgres")).toBe(
      "postgresql://u:p%2Fw%23x@h:5432/postgres",
    );
    expect(normalizeDbUrl("postgresql://u:p%2Fw@h:5432/postgres")).toBe(
      "postgresql://u:p%2Fw@h:5432/postgres",
    );
  });
});
