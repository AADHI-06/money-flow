import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { expectDbError, TestDb } from "./harness";

let db: TestDb;

beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.close();
});

async function consume(key: string, limit: number, windowSeconds: number) {
  const [row] = await db.rows<{ ok: boolean }>(
    "service_role",
    "select public.consume_rate_limit($1, $2, $3) as ok",
    [key, limit, windowSeconds],
  );
  return row?.ok;
}

describe("consume_rate_limit", () => {
  it("allows up to the limit within a window, then denies", async () => {
    const results: (boolean | undefined)[] = [];
    for (let i = 0; i < 4; i++) results.push(await consume("login:test-a", 3, 60));
    expect(results).toEqual([true, true, true, false]);
  });

  it("tracks keys independently", async () => {
    expect(await consume("login:test-b", 1, 60)).toBe(true);
    expect(await consume("login:test-c", 1, 60)).toBe(true);
    expect(await consume("login:test-b", 1, 60)).toBe(false);
  });

  it("resets after the window elapses", async () => {
    expect(await consume("login:test-d", 1, 60)).toBe(true);
    expect(await consume("login:test-d", 1, 60)).toBe(false);
    await db.rows(
      "postgres",
      "update private.rate_limit_buckets set window_started_at = now() - interval '61 seconds' where key = $1",
      ["login:test-d"],
    );
    expect(await consume("login:test-d", 1, 60)).toBe(true);
  });

  it("rejects invalid arguments", async () => {
    await expectDbError(
      db.rows("service_role", "select public.consume_rate_limit('', 1, 60)"),
      /invalid rate limit arguments/,
    );
    await expectDbError(
      db.rows("service_role", "select public.consume_rate_limit('k', 0, 60)"),
      /invalid rate limit arguments/,
    );
  });

  it("is not callable by anon or authenticated users", async () => {
    const user = await db.createUser("rl@example.test");
    await expectDbError(
      db.rows("anon", "select public.consume_rate_limit('k', 5, 60)"),
      /permission denied/,
    );
    await expectDbError(
      db.rows({ user }, "select public.consume_rate_limit('k', 5, 60)"),
      /permission denied/,
    );
  });

  it("the bucket table is not readable by API roles", async () => {
    const user = await db.createUser("rl2@example.test");
    await expectDbError(
      db.rows({ user }, "select * from private.rate_limit_buckets"),
      /permission denied/,
    );
  });
});
