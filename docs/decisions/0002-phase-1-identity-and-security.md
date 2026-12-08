# 0002: Phase 1 identity, access model, and security testing

- **Status:** Accepted (2026-11-24, with Phase 1 approval)
- **Date:** 2026-11-24
- **Area:** database, auth, workspace access, tooling

## Context

Phase 1 delivers authentication, profiles, Personal workspace provisioning,
the workspace and membership schema, RLS, and security tests
(`docs/DEVELOPMENT_ROADMAP.md`). Several choices go beyond the logical model
in `docs/DATABASE_SCHEMA.md` or depend on this environment, which has no
Docker or local PostgreSQL.

## Decision

1. **Clients never write workspaces, memberships, or audit logs directly.**
   - API roles get `SELECT` only.
   - Mutations happen only inside `SECURITY DEFINER` functions. In Phase 1
     that is only Personal provisioning; Phase 4 adds create, invite,
     role-change, remove, and transfer.
   - This makes role escalation and self-joining impossible by construction,
     rather than relying on complex `UPDATE` policies.
2. **Invariants live in the database:**
   - one Personal workspace per user
   - the Personal workspace has only its owner as a member
   - a Duo has at most 2 active members (the workspace row is locked)
   - exactly one active owner matching `owner_id` (deferred check at commit)
   - one active membership per user per workspace
   - removed memberships are never reactivated
   - closed workspaces accept no new members
   - INR only, and the workspace type is immutable

   These triggers run as `SECURITY DEFINER`, so their counts never depend on
   the caller's RLS view. A mutation probe found that an invoker-rights
   trigger would evaluate on a filtered subset.

3. **Users cannot be hard-deleted while they own workspaces or memberships.**
   The foreign keys use `ON DELETE RESTRICT`. Account deletion needs a
   dedicated, documented workflow (PRD §5.1, later phase), so that financial
   history is never silently lost.
4. **`audit_logs`** is append-only for every role, enforced by triggers. It is
   readable by workspace owners and admins. `actor_id` has no foreign key, so
   attribution can survive future account anonymisation.
5. **Auth rate limiting is backed by the database.** Supabase Auth's per-IP
   limits see the Next.js server's IP, not the client's. The app keeps
   fixed-window counters in `private.rate_limit_buckets` through
   `public.consume_rate_limit`:
   - keys are SHA-256 hashes of the client IP or email; raw values are never
     stored
   - the function is callable only by the service role, which is the only
     use of `SUPABASE_SERVICE_ROLE_KEY` today
   - it fails closed when the limiter is unreachable
6. **The session proxy** (`src/proxy.ts`) uses `getClaims()` for optimistic
   redirects only. Server code uses `getUser()` through `requireUser()`, and
   RLS is the final boundary.
7. **Email links use token hashes** (`/auth/confirm` with `verifyOtp`), with a
   fallback to PKCE `code` exchange. Token-hash links work across devices.
   `next` is restricted to same-origin paths.
8. **The password policy** is at least 10 characters, with letters and
   digits, and at most 72 bytes (the bcrypt limit). It is enforced in Zod and
   in Supabase Auth.
9. **Database security tests run in PGlite** (PostgreSQL compiled to WASM,
   running in-process), with a minimal Supabase stand-in:
   - `auth.users` and `auth.uid()`
   - the `anon`, `authenticated` and `service_role` roles
   - Supabase's default grants

   They run in `npm test` with no Docker or network.

10. **Database types are generated** from the dev database (`npm run db:types`).
    They were hand-written until a database was available.
11. **E2E** builds into `.next-e2e/` with placeholder Supabase settings.
    Signed-in tests run only when `E2E_SUPABASE_*` and `E2E_USER_*` point at a
    non-production project.

## Alternatives considered

- **Running RLS tests only against `supabase start` (Docker) with pgTAP.**
  This is the most faithful option, but it isn't available here. It is
  recommended as an additional CI job once Docker is available. The
  migrations need no changes for it.
- **App-level rate limiting with Redis or Upstash.** Rejected because it adds
  infrastructure and a vendor. It can replace the Postgres limiter later
  without changing callers.
- **Fine-grained `UPDATE` policies on memberships.** Rejected because they
  are harder to reason about and easier to get wrong than narrow RPCs.
- **`ON DELETE CASCADE` from `auth.users`.** Rejected because deleting one
  user could silently erase shared financial history.

## Consequences

- **PGlite limits.** PGlite runs PostgreSQL 19 and the shim is not Supabase.
  Behaviour specific to Supabase (GoTrue, PostgREST, `auth` schema details,
  PostgreSQL 15/17 differences) is not covered. The policies and grants use
  standard PostgreSQL, but they must also be checked against a real Supabase
  database before production (Phase 10 at the latest).
- **Signed-in E2E coverage depends on a provisioned dev project.**
- **The service-role key is required at runtime** for sign-in, sign-up, and
  password reset.
- **Behind proxies other than Vercel,** `x-forwarded-for` must be overwritten
  by the trusted proxy, or IP-based limits can be bypassed.
- **User-scoped Supabase access is request-time only.** The server client
  calls `connection()` after `cookies()`. Partial Prefetching prerenders each
  linked route's shell per session, where `cookies()` resolves. Without
  `connection()`, those prefetches ran Supabase auth and queries: they read the
  clock, which Cache Components rejects, and made about 9 remote calls per page
  view. Signed-in content is therefore never part of a prefetched shell.

## Verification against a real Supabase project (2026-11-24)

The migrations were applied to a development project (PostgreSQL 17, hosted).

- **Database suite on real Postgres:** 65 of 66 security tests pass with
  `npm run test:db:remote`. Each test file runs in one rolled-back transaction,
  so nothing persists. The remaining test needs `ALTER` on `auth.users`, which
  the hosted `postgres` role does not own, so it runs in PGlite only.
- **API checks:** 9 checks pass through GoTrue and PostgREST, run as
  synthetic users (`supabase/tests/api.remote.test.ts`).
- **Catalog audit:** `npm run db:inspect` is clean:
  - RLS is enabled on every table
  - `anon` has no grants
  - `authenticated` has `SELECT` only, plus `UPDATE` on three profile columns
  - every `SECURITY DEFINER` function pins `search_path`
  - no unintended `EXECUTE` grants
- **Signed-in E2E:** 71 tests pass with `npm run test:e2e:dev`. This includes
  sign-in through the database rate limiter and the repair path: the test user
  was created before the migrations, and `ensure_personal_workspace()`
  provisioned it on first visit.
- **Types:** `src/types/database.ts` is now generated (`npm run db:types`).

This addresses the PGlite limitation above for the Phase 1 objects. New
migrations must repeat these checks.

## Migration plan

- Apply `supabase/migrations/20261124120000_identity_and_workspaces.sql` and
  `20261124120100_auth_rate_limits.sql` with `npx supabase db push` to a dev
  project.
- Users created before the migration are provisioned on first visit through
  `ensure_personal_workspace()`.
- To roll back on a fresh dev database, drop the objects in reverse order.
  No production data exists yet.
