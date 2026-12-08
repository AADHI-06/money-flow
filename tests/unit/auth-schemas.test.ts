import { describe, expect, it } from "vitest";

import { isValidTimeZone, profileSchema, timezoneOptions } from "@/modules/auth/profile";
import {
  newPasswordSchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
  toFieldErrors,
} from "@/modules/auth/schemas";

describe("email normalization", () => {
  it("trims and lowercases emails", () => {
    const result = signInSchema.parse({ email: "  Asha@Example.TEST ", password: "x" });
    expect(result.email).toBe("asha@example.test");
  });

  it("rejects malformed emails with a field error", () => {
    const result = signInSchema.safeParse({ email: "not-an-email", password: "x" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(toFieldErrors(result.error).email).toBe("Enter a valid email address.");
    }
  });
});

describe("new password policy", () => {
  it.each(["abcdefghi1", "correct horse 9 battery", "Pässwörter12"])(
    "accepts %j",
    (pw) => {
      expect(newPasswordSchema.safeParse(pw).success).toBe(true);
    },
  );

  it.each([
    ["short1", "Use at least 10 characters."],
    ["onlyletterslong", "Include at least one letter and one number."],
    ["1234567890", "Include at least one letter and one number."],
    [`${"a1".repeat(36)}x`, "Use at most 72 bytes."],
  ])("rejects %j", (pw, message) => {
    const result = newPasswordSchema.safeParse(pw);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toBe(message);
  });

  it("counts bytes, not characters, against the bcrypt limit", () => {
    // 36 two-byte characters = 72 bytes (ok); 37 = 74 bytes (rejected).
    expect(newPasswordSchema.safeParse(`1${"é".repeat(35)}a`).success).toBe(true);
    expect(newPasswordSchema.safeParse(`1${"é".repeat(37)}`).success).toBe(false);
  });

  it("does not apply the new-password policy to sign-in", () => {
    expect(signInSchema.safeParse({ email: "a@b.test", password: "old" }).success).toBe(
      true,
    );
  });
});

describe("sign-up", () => {
  it("treats a blank display name as absent", () => {
    const r = signUpSchema.parse({
      displayName: "   ",
      email: "a@b.test",
      password: "abcdefghi1",
    });
    expect(r.displayName).toBeNull();
  });

  it("limits display names to 80 characters", () => {
    const r = signUpSchema.safeParse({
      displayName: "x".repeat(81),
      email: "a@b.test",
      password: "abcdefghi1",
    });
    expect(r.success).toBe(false);
  });
});

describe("password reset", () => {
  it("requires matching confirmation", () => {
    const r = resetPasswordSchema.safeParse({
      password: "abcdefghi1",
      confirmPassword: "abcdefghi2",
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(toFieldErrors(r.error).confirmPassword).toBe("Passwords do not match.");
    }
  });
});

describe("profile", () => {
  it("accepts a valid IANA timezone and trims the display name", () => {
    expect(
      profileSchema.parse({ displayName: "  Asha ", timezone: "Asia/Kolkata" }),
    ).toEqual({
      displayName: "Asha",
      timezone: "Asia/Kolkata",
    });
  });

  it("rejects unknown timezones", () => {
    const r = profileSchema.safeParse({ displayName: "", timezone: "Mars/Olympus" });
    expect(r.success).toBe(false);
  });
});

describe("timezone options", () => {
  it("offers Asia/Kolkata (ICU lists only the legacy Asia/Calcutta)", () => {
    const options = timezoneOptions();
    expect(options).toContain("Asia/Kolkata");
    expect(options).not.toContain("Asia/Calcutta");
  });

  it("always includes the user's saved timezone", () => {
    expect(timezoneOptions("Asia/Calcutta")).toContain("Asia/Calcutta");
  });

  it("validates canonical names and aliases, rejects unknown zones", () => {
    expect(isValidTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidTimeZone("Asia/Calcutta")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
  });
});
