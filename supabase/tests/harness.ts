import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

const ROOT = join(import.meta.dirname, "..", "..");
const MIGRATIONS_DIR = join(ROOT, "supabase", "migrations");
const SHIM = readFileSync(join(import.meta.dirname, "supabase-shim.sql"), "utf8");

export type Role = "postgres" | "anon" | "service_role" | { user: string };

export type WorkspaceType = "personal" | "duo" | "group";
export type WorkspaceRole = "owner" | "admin" | "member";

/** Minimal query surface shared by PGlite transactions and node-postgres. */
export interface Tx {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
}

/**
 * Where the security tests run:
 * - "pglite" (default): in-process PostgreSQL loaded with the Supabase shim
 *   and every migration. Hermetic, no network.
 * - "remote": a real Supabase database (SUPABASE_DB_URL) that already has the
 *   migrations applied. Each test file runs inside ONE transaction that is
 *   rolled back on close, so nothing is persisted. Use a development project
 *   only. Started via `npm run test:db:remote`.
 */
export const DB_TEST_TARGET: "pglite" | "remote" =
  process.env.DB_TEST_TARGET === "remote" ? "remote" : "pglite";

export const isRemote = DB_TEST_TARGET === "remote";

interface Backend {
  /** Runs fn atomically; changes persist only as far as the backend allows. */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

class PgliteBackend implements Backend {
  private constructor(private readonly db: PGlite) {}

  static async create(): Promise<PgliteBackend> {
    const db = await PGlite.create();
    await db.exec(SHIM);
    const migrations = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of migrations) {
      try {
        await db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
      } catch (error) {
        throw new Error(`Migration ${file} failed: ${String(error)}`);
      }
    }
    return new PgliteBackend(db);
  }

  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => fn(tx));
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}

/** Percent-encodes the password component (Supabase shows it raw). */
function normalizeDbUrl(url: string): string {
  const match = url.match(/^(postgres(?:ql)?:\/\/[^:/@]+:)(.*)(@[^@/]+\/.*)$/s);
  if (!match) return url;
  const [, prefix, password, suffix] = match;
  if (/%[0-9A-Fa-f]{2}/.test(password!)) return url;
  return `${prefix}${encodeURIComponent(password!)}${suffix}`;
}

/**
 * Real Supabase Postgres. One connection and one outer transaction per test
 * file; every `transaction()` is a SAVEPOINT. Deferred constraints are forced
 * at the end of each savepoint (SET CONSTRAINTS ALL IMMEDIATE) so commit-time
 * invariants are exercised exactly as a real COMMIT would.
 */
class RemoteBackend implements Backend {
  private counter = 0;

  private constructor(private readonly client: pg.Client) {}

  static async create(): Promise<RemoteBackend> {
    const url = process.env.SUPABASE_DB_URL;
    if (!url) throw new Error("SUPABASE_DB_URL is required for remote DB tests");
    const client = new pg.Client({
      connectionString: normalizeDbUrl(url),
      ssl: { rejectUnauthorized: false },
    });
    await client.connect();
    // If the network drops mid-run, the pooler can keep this session open
    // "idle in transaction", holding locks that stall later test files and
    // the dev app. Let Postgres end such an abandoned session by itself.
    await client.query("set idle_in_transaction_session_timeout = '2min'");
    await client.query("begin");
    return new RemoteBackend(client);
  }

  private tx(): Tx {
    return {
      query: async <T>(sql: string, params: unknown[] = []) => {
        const result = await this.client.query(sql, params);
        return { rows: result.rows as T[] };
      },
      exec: (sql: string) => this.client.query(sql),
    };
  }

  async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const sp = `sp_${++this.counter}`;
    await this.client.query(`savepoint ${sp}`);
    try {
      const result = await fn(this.tx());
      await this.client.query("reset role");
      await this.client.query("select set_config('request.jwt.claims', '', true)");
      await this.client.query("set constraints all immediate");
      await this.client.query("set constraints all deferred");
      await this.client.query(`release savepoint ${sp}`);
      return result;
    } catch (error) {
      await this.client.query(`rollback to savepoint ${sp}`);
      await this.client.query(`release savepoint ${sp}`);
      await this.client.query("reset role");
      await this.client.query("set constraints all deferred");
      throw error;
    }
  }

  async close(): Promise<void> {
    try {
      await this.client.query("rollback");
    } finally {
      await this.client.end();
    }
  }
}

/**
 * Test database. Each call to `as()` runs atomically with the requested API
 * role and JWT claims, exactly as PostgREST would.
 */
export class TestDb {
  private constructor(private readonly backend: Backend) {}

  static async create(): Promise<TestDb> {
    const backend = isRemote
      ? await RemoteBackend.create()
      : await PgliteBackend.create();
    return new TestDb(backend);
  }

  async close(): Promise<void> {
    await this.backend.close();
  }

  /** Runs `fn` atomically as the given role. */
  async as<T>(role: Role, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.backend.transaction(async (tx) => {
      if (role !== "postgres") {
        const dbRole = typeof role === "string" ? role : "authenticated";
        const claims =
          typeof role === "string"
            ? { role: dbRole }
            : { sub: role.user, role: "authenticated" };
        await tx.exec(`set local role ${dbRole}`);
        await tx.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify(claims),
        ]);
      }
      return fn(tx);
    });
  }

  /** Query helper returning rows. */
  async rows<T = Record<string, unknown>>(
    role: Role,
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    return this.as(role, async (tx) => (await tx.query<T>(sql, params)).rows);
  }

  /** Simulates Supabase Auth creating a user (fires the provisioning trigger). */
  async createUser(
    email: string,
    metadata: Record<string, unknown> = {},
    { confirmed = true }: { confirmed?: boolean } = {},
  ): Promise<string> {
    const [row] = await this.rows<{ id: string }>(
      "postgres",
      `insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
       values (gen_random_uuid(), $1, $2, case when $3 then now() end) returning id`,
      [email, JSON.stringify(metadata), confirmed],
    );
    if (!row) throw new Error("user insert failed");
    return row.id;
  }

  async personalWorkspaceId(userId: string): Promise<string> {
    const [row] = await this.rows<{ id: string }>(
      "postgres",
      "select id from public.workspaces where owner_id = $1 and type = 'personal'",
      [userId],
    );
    if (!row) throw new Error("personal workspace missing");
    return row.id;
  }

  /**
   * Test fixture: creates a shared workspace with memberships, as a trusted
   * superuser (production creation RPCs arrive in Phase 4). Triggers and
   * deferred constraints still apply.
   */
  async createSharedWorkspace(
    type: Exclude<WorkspaceType, "personal">,
    ownerId: string,
    members: { userId: string; role: Exclude<WorkspaceRole, "owner"> }[] = [],
    name = `${type} space`,
  ): Promise<string> {
    return this.as("postgres", async (tx) => {
      const ws = await tx.query<{ id: string }>(
        "insert into public.workspaces (type, name, owner_id) values ($1, $2, $3) returning id",
        [type, name, ownerId],
      );
      const id = ws.rows[0]!.id;
      await tx.query(
        "insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')",
        [id, ownerId],
      );
      for (const m of members) {
        await tx.query(
          "insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, $3)",
          [id, m.userId, m.role],
        );
      }
      return id;
    });
  }

  async removeMember(workspaceId: string, userId: string): Promise<void> {
    await this.rows(
      "postgres",
      `update public.workspace_members set status = 'removed', removed_at = now()
       where workspace_id = $1 and user_id = $2 and status = 'active'`,
      [workspaceId, userId],
    );
  }
}

/** Asserts a promise rejects with a Postgres error whose message matches. */
export async function expectDbError(
  promise: Promise<unknown>,
  pattern: RegExp,
): Promise<void> {
  try {
    await promise;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!pattern.test(message)) {
      throw new Error(`Expected error matching ${pattern}, got: ${message}`);
    }
    return;
  }
  throw new Error(`Expected error matching ${pattern}, but the statement succeeded`);
}
