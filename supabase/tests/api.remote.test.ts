import { randomBytes } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "@/types/database";

import { isRemote } from "./harness";

/**
 * End-to-end authorization checks through the REAL Supabase stack
 * (GoTrue + PostgREST + RLS), as two synthetic users. Remote only.
 *
 * Users `rls-api-a@example.test` / `rls-api-b@example.test` are reused across
 * runs (they cannot be deleted while they own a Personal workspace, by
 * design). Their passwords are random per run and never printed.
 */
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const secretKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

const noSession = { auth: { persistSession: false, autoRefreshToken: false } } as const;

type Client = SupabaseClient<Database>;

async function ensureUser(
  admin: Client,
  email: string,
): Promise<{ id: string; password: string }> {
  const password = `${randomBytes(18).toString("base64url")}9a`;
  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (!created.error && created.data.user) return { id: created.data.user.id, password };

  // Already exists: find it and rotate the password.
  for (let page = 1; page < 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const user = data.users.find((u) => u.email === email);
    if (user) {
      const { error: updateError } = await admin.auth.admin.updateUserById(user.id, {
        password,
        email_confirm: true,
      });
      if (updateError) throw updateError;
      return { id: user.id, password };
    }
    if (data.users.length < 200) break;
  }
  throw new Error(`could not create or find ${email}: ${created.error?.message}`);
}

async function signedInClient(email: string, password: string): Promise<Client> {
  const client = createClient<Database>(url, publishableKey, noSession);
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`sign-in failed for ${email}: ${error.message}`);
  return client;
}

describe.skipIf(!isRemote)("real Supabase API authorization", () => {
  let admin: Client;
  let anon: Client;
  let a: Client;
  let b: Client;
  let userA: string;
  let userB: string;
  let personalA: string;
  let personalB: string;

  beforeAll(async () => {
    admin = createClient<Database>(url, secretKey, noSession);
    anon = createClient<Database>(url, publishableKey, noSession);
    const ua = await ensureUser(admin, "rls-api-a@example.test");
    const ub = await ensureUser(admin, "rls-api-b@example.test");
    userA = ua.id;
    userB = ub.id;
    a = await signedInClient("rls-api-a@example.test", ua.password);
    b = await signedInClient("rls-api-b@example.test", ub.password);

    const { data: wa, error: ea } = await a.rpc("ensure_personal_workspace");
    const { data: wb, error: eb } = await b.rpc("ensure_personal_workspace");
    if (ea || eb || !wa || !wb) throw new Error("provisioning RPC failed");
    personalA = wa;
    personalB = wb;
  }, 60_000);

  afterAll(async () => {
    await Promise.all([a?.auth.signOut(), b?.auth.signOut()]);
  });

  it("signup trigger / RPC provisioned exactly one Personal workspace each", async () => {
    const { data, error } = await a
      .from("workspaces")
      .select("id, type, owner_id, currency");
    expect(error).toBeNull();
    expect(data).toEqual([
      { id: personalA, type: "personal", owner_id: userA, currency: "INR" },
    ]);
    expect(personalA).not.toBe(personalB);
  });

  it("ensure_personal_workspace is idempotent through the API", async () => {
    const { data } = await a.rpc("ensure_personal_workspace");
    expect(data).toBe(personalA);
  });

  it("a user cannot read another user's workspace, membership, or profile", async () => {
    const ws = await a.from("workspaces").select("id").eq("id", personalB);
    expect(ws.error).toBeNull();
    expect(ws.data).toEqual([]);

    const members = await a
      .from("workspace_members")
      .select("id")
      .eq("workspace_id", personalB);
    expect(members.data).toEqual([]);

    const profile = await a.from("profiles").select("id").eq("id", userB);
    expect(profile.data).toEqual([]);

    const ownProfile = await a.from("profiles").select("id");
    expect(ownProfile.data).toEqual([{ id: userA }]);
  });

  it("anonymous API calls cannot read any identity table", async () => {
    for (const table of [
      "profiles",
      "workspaces",
      "workspace_members",
      "audit_logs",
    ] as const) {
      const { data, error } = await anon.from(table).select("*");
      expect(error?.code ?? (data?.length === 0 ? "empty" : "LEAK")).not.toBe("LEAK");
      expect(data ?? []).toEqual([]);
    }
  });

  it("direct writes to workspaces and memberships are rejected", async () => {
    // Bypass the typed client to send writes the schema intentionally forbids.
    const raw = a as unknown as SupabaseClient;
    const insert = await raw
      .from("workspaces")
      .insert({ type: "group", name: "Sneaky", owner_id: userA });
    expect(insert.error?.code).toBe("42501");

    const elevate = await raw
      .from("workspace_members")
      .update({ role: "admin" })
      .eq("workspace_id", personalA);
    expect(elevate.error?.code).toBe("42501");

    const join = await raw
      .from("workspace_members")
      .insert({ workspace_id: personalB, user_id: userA, role: "member" });
    expect(join.error?.code).toBe("42501");
  });

  it("users can update only their own profile's allowed columns", async () => {
    const name = `API check ${Date.now() % 100000}`;
    const own = await a
      .from("profiles")
      .update({ display_name: name })
      .eq("id", userA)
      .select("display_name");
    expect(own.error).toBeNull();
    expect(own.data).toEqual([{ display_name: name }]);

    const other = await a
      .from("profiles")
      .update({ display_name: "hijacked" })
      .eq("id", userB)
      .select("id");
    expect(other.data).toEqual([]);

    const raw = a as unknown as SupabaseClient;
    const forbiddenColumn = await raw
      .from("profiles")
      .update({ avatar_path: "x" })
      .eq("id", userA);
    expect(forbiddenColumn.error?.code).toBe("42501");
  });

  it("users cannot read or tamper with the audit log of others", async () => {
    const foreign = await a.from("audit_logs").select("id").eq("workspace_id", personalB);
    expect(foreign.data).toEqual([]);
    const own = await a.from("audit_logs").select("action").eq("workspace_id", personalA);
    expect(own.data?.map((r) => r.action)).toEqual(
      expect.arrayContaining(["workspace.provisioned", "membership.created"]),
    );
  });

  it("the rate limiter is callable by the server key only", async () => {
    const asUser = await a.rpc("consume_rate_limit", {
      p_key: "api-check:user",
      p_limit: 5,
      p_window_seconds: 60,
    });
    expect(asUser.error?.code).toBe("42501");

    const asAnon = await anon.rpc("consume_rate_limit", {
      p_key: "api-check:anon",
      p_limit: 5,
      p_window_seconds: 60,
    });
    expect(asAnon.error).not.toBeNull();

    const asServer = await admin.rpc("consume_rate_limit", {
      p_key: `api-check:server:${Date.now()}`,
      p_limit: 5,
      p_window_seconds: 60,
    });
    expect(asServer.error).toBeNull();
    expect(asServer.data).toBe(true);
  });

  it("private helper schema is not exposed through the API", async () => {
    const raw = a as unknown as SupabaseClient;
    const { error } = await raw.schema("private").rpc("is_active_member", {
      p_workspace_id: personalB,
    });
    expect(error).not.toBeNull();
  });

  describe("ledger through the API", () => {
    let bankA: string;

    beforeAll(async () => {
      const { data, error } = await a.rpc("create_account", {
        p_workspace_id: personalA,
        p_name: `API bank ${randomBytes(4).toString("hex")}`,
        p_type: "bank",
        p_opening_balance_paise: 10_000_00,
        p_opening_date: new Date().toISOString().slice(0, 10),
        p_idempotency_key: randomBytes(16).toString("hex"),
      });
      if (error || !data) throw new Error(`create_account failed: ${error?.message}`);
      bankA = data;
    });

    afterAll(async () => {
      await a.rpc("archive_account", { p_workspace_id: personalA, p_account_id: bankA });
    });

    it("posting via RPC updates the ledger-derived balance (sent as text)", async () => {
      const { error } = await a.rpc("record_expense", {
        p_workspace_id: personalA,
        p_funding_account_id: bankA,
        p_amount_paise: 1_234_56,
        p_effective_date: new Date().toISOString().slice(0, 10),
        p_description: "API check",
        p_idempotency_key: randomBytes(16).toString("hex"),
      });
      expect(error).toBeNull();
      const { data } = await a
        .from("account_balances")
        .select("balance_paise")
        .eq("account_id", bankA)
        .single();
      expect(typeof data?.balance_paise).toBe("string");
      expect(data?.balance_paise).toBe(String(10_000_00 - 1_234_56));
    });

    it("another user cannot read, or post to, the account", async () => {
      const rawB = b as unknown as SupabaseClient;
      for (const table of ["accounts", "account_balances", "journal_entries"]) {
        const { data } = await rawB
          .from(table)
          .select("workspace_id")
          .eq("workspace_id", personalA);
        expect(data ?? []).toEqual([]);
      }
      const { error } = await b.rpc("record_income", {
        p_workspace_id: personalA,
        p_account_id: bankA,
        p_amount_paise: 1,
        p_effective_date: new Date().toISOString().slice(0, 10),
        p_description: "",
        p_idempotency_key: randomBytes(16).toString("hex"),
      });
      expect(error?.code).toBe("42501");
    });

    it("direct ledger writes are rejected through the API", async () => {
      const raw = a as unknown as SupabaseClient;
      const line = await raw.from("ledger_entries").insert({
        workspace_id: personalA,
        journal_id: bankA,
        line_no: 1,
        account_id: bankA,
        side: "debit",
        amount_paise: 1,
      });
      expect(line.error?.code).toBe("42501");
      const edit = await raw.from("accounts").update({ name: "Renamed" }).eq("id", bankA);
      expect(edit.error?.code).toBe("42501");
    });
  });
});
