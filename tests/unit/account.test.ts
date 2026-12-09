import { crc32, inflateRawSync } from "node:zlib";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { createZip } from "@/lib/zip";

/** ADR 0010 §7: the data export archive and the delete-account action. */

function readZip(bytes: Uint8Array) {
  const buf = Buffer.from(bytes);
  const end = buf.length - 22;
  expect(buf.readUInt32LE(end)).toBe(0x06054b50);
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const entries: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const crc = buf.readUInt32LE(p + 16);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const localNameLen = buf.readUInt16LE(offset + 26);
    const start = offset + 30 + localNameLen;
    const data = inflateRawSync(buf.subarray(start, start + size));
    expect(crc32(data)).toBe(crc);
    entries[name] = data.toString("utf8");
    p += 46 + nameLen;
  }
  return entries;
}

describe("zip", () => {
  it("round-trips files, including UTF-8 content", () => {
    const zip = createZip(
      [
        { name: "README.txt", data: "hello" },
        { name: "personal/transactions.csv", data: "﻿Amount\r\n₹ 1,234.50\r\n" },
        { name: "empty.csv", data: "" },
      ],
      new Date("2026-12-09T10:20:30Z"),
    );
    expect(readZip(zip)).toEqual({
      "README.txt": "hello",
      "personal/transactions.csv": "﻿Amount\r\n₹ 1,234.50\r\n",
      "empty.csv": "",
    });
  });

  it("refuses unsafe entry names", () => {
    for (const name of [
      "../evil.csv",
      "a/../b.csv",
      "./x.csv",
      "/abs.csv",
      "a\\b.csv",
      "a//b.csv",
      "",
    ])
      expect(() => createZip([{ name, data: "x" }])).toThrow(/invalid zip entry name/);
  });
});

// ---------------------------------------------------------------------------
const rpc = vi.fn();
const signOut = vi.fn();
const deleteUser = vi.fn();
const consume = vi.fn();
const redirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT ${url}`);
});

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => redirect(u) }));
vi.mock("@/modules/auth/session", () => ({
  requireUser: async () => ({ id: "user-1", email: "Me@Example.test" }),
}));
vi.mock("@/modules/auth/rate-limit", () => ({ consumeRateLimits: () => consume() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc, auth: { signOut } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ auth: { admin: { deleteUser } } }),
}));

const { deleteAccountAction } = await import("@/modules/account/actions");
const form = (email: string | null) => {
  const f = new FormData();
  if (email !== null) f.set("confirmEmail", email);
  return f;
};

describe("delete account action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    consume.mockResolvedValue("allowed");
    rpc.mockResolvedValue({ error: null });
    deleteUser.mockResolvedValue({ error: null });
  });

  it("needs the account's email typed, before touching anything", async () => {
    for (const typed of [null, "", "other@example.test"]) {
      const state = await deleteAccountAction({ status: "idle" }, form(typed));
      expect(state).toMatchObject({
        status: "error",
        fieldErrors: {
          confirmEmail: expect.stringMatching(/email address of this account/),
        },
      });
    }
    expect(consume).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("deletes the data, then the sign-in, then signs out", async () => {
    await expect(
      deleteAccountAction({ status: "idle" }, form(" me@example.test ")),
    ).rejects.toThrow("REDIRECT /login?deleted=1");
    expect(rpc).toHaveBeenCalledWith("delete_my_account", {
      p_confirm_email: "me@example.test",
    });
    expect(deleteUser).toHaveBeenCalledWith("user-1");
    expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(
      deleteUser.mock.invocationCallOrder[0]!,
    );
    expect(signOut).toHaveBeenCalled();
  });

  it("keeps the sign-in when the database refuses", async () => {
    rpc.mockResolvedValue({
      error: {
        code: "22023",
        message:
          "transfer ownership of, or close, the shared spaces you own before deleting your account",
      },
    });
    const state = await deleteAccountAction({ status: "idle" }, form("me@example.test"));
    expect(state).toMatchObject({
      status: "error",
      message: /Transfer ownership or close it first/,
    });
    expect(deleteUser).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("is rate-limited and reports a failed sign-in deletion without signing out", async () => {
    consume.mockResolvedValue("limited");
    expect(
      await deleteAccountAction({ status: "idle" }, form("me@example.test")),
    ).toMatchObject({
      message: /Too many attempts/,
    });
    expect(rpc).not.toHaveBeenCalled();

    consume.mockResolvedValue("allowed");
    deleteUser.mockResolvedValue({ error: { status: 500 } });
    expect(
      await deleteAccountAction({ status: "idle" }, form("me@example.test")),
    ).toMatchObject({
      message: /could not be deleted right now/,
    });
    expect(signOut).not.toHaveBeenCalled();
  });
});
