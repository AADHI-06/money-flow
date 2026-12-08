import { describe, expect, it } from "vitest";

import {
  EnvValidationError,
  findExposedSecretNames,
  parsePublicEnv,
  parseServerEnv,
} from "@/config/env.schema";

const validPublic = {
  NEXT_PUBLIC_SUPABASE_URL: "https://example-project.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon-key",
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
};

const validServer = {
  ...validPublic,
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
};

describe("parsePublicEnv", () => {
  it("accepts a complete public configuration", () => {
    expect(parsePublicEnv(validPublic)).toEqual(validPublic);
  });

  it("does not include server-only keys in the public result", () => {
    const result = parsePublicEnv(validServer);
    expect(result).not.toHaveProperty("SUPABASE_SERVICE_ROLE_KEY");
  });

  it("rejects missing and blank values, naming each variable", () => {
    const run = () =>
      parsePublicEnv({
        ...validPublic,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "  ",
        NEXT_PUBLIC_APP_URL: undefined,
      });
    expect(run).toThrow(EnvValidationError);
    expect(run).toThrow(/NEXT_PUBLIC_SUPABASE_ANON_KEY is required/);
    expect(run).toThrow(/NEXT_PUBLIC_APP_URL is required/);
  });

  it("rejects non-http URLs", () => {
    expect(() =>
      parsePublicEnv({ ...validPublic, NEXT_PUBLIC_SUPABASE_URL: "javascript:alert(1)" }),
    ).toThrow(/NEXT_PUBLIC_SUPABASE_URL must be a valid http\(s\) URL/);
  });
});

describe("parseServerEnv", () => {
  it("accepts a complete server configuration", () => {
    expect(parseServerEnv(validServer)).toEqual(validServer);
  });

  it("requires the service-role key", () => {
    expect(() => parseServerEnv(validPublic)).toThrow(
      /SUPABASE_SERVICE_ROLE_KEY is required/,
    );
  });

  it("never echoes secret values in error messages", () => {
    const secret = "super-secret-value-123";
    try {
      parseServerEnv({ ...validServer, NEXT_PUBLIC_SUPABASE_URL: secret });
      expect.unreachable("expected validation to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      expect(String(error)).not.toContain(secret);
    }
  });

  it("refuses secrets published with the NEXT_PUBLIC_ prefix", () => {
    expect(() =>
      parseServerEnv({ ...validServer, NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "leaked" }),
    ).toThrow(/browser-exposed NEXT_PUBLIC_ prefix/);
  });
});

describe("findExposedSecretNames", () => {
  it("flags only NEXT_PUBLIC_ names containing secret markers", () => {
    expect(
      findExposedSecretNames({
        NEXT_PUBLIC_SUPABASE_URL: "x",
        NEXT_PUBLIC_API_SECRET: "x",
        NEXT_PUBLIC_PRIVATE_TOKEN: "x",
        SUPABASE_SERVICE_ROLE_KEY: "x",
      }),
    ).toEqual(["NEXT_PUBLIC_API_SECRET", "NEXT_PUBLIC_PRIVATE_TOKEN"]);
  });
});
