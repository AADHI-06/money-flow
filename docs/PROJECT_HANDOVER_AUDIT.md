# Project Handover Audit

- **Date:** 2026-12-08
- **Scope:** the whole repository at `D:\money-flow\money-management-claude-package`
- **Method:** I read every document under `docs/`, the README, CLAUDE.md, the
  configuration files, every migration and the application source. I then ran
  each quality gate locally and probed the ledger functions with new database
  tests. I did not change the hosted Supabase project, and I did not run
  `test:db:remote` or `test:e2e:dev`, because both act on the dev project.

## Summary

Phases 0 to 3 are implemented to a high standard, and every local gate passes.
The schema enforces the ledger rules in PostgreSQL itself: balance checked at
commit, immutability triggers, typed posting RPCs, RLS on every table, and no
client write grants. The audit found one real financial-integrity bug, an
idempotency-key reuse in `reverse_journal` and `record_refund`. It is fixed
by a new migration, applied to the dev project on 2026-12-08 and verified
there (see the follow-up section at the end). Phase 3 is still
awaiting your acceptance review (ADR 0004 is Proposed). Phase 4 (Duo and Group)
is next.

## A. Implementation status by phase

| Phase                                       | Status                                         | Evidence                                                                                                                                                                                                     |
| ------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0. Foundation                               | Completed and verified                         | Clean typecheck, lint, format and build (this audit). ADR 0001 accepted.                                                                                                                                     |
| 1. Identity and security                    | Completed and verified locally                 | 66 PGlite RLS tests pass. Remote and API checks were reported on 2026-11-24; not re-run here. ADR 0002 accepted.                                                                                            |
| 2. Accounts and ledger                      | Completed; one bug found and fixed             | Invariant tests pass. The reversal key-reuse bug below was present since this phase. ADR 0003 accepted.                                                                                                      |
| 3. Personal transactions and dashboard      | Implemented, awaiting review; same bug in refunds | Tests and build pass. Signed-in E2E not re-run (no `E2E_USER_*` in `.env.local`). ADR 0004 is **Proposed**.                                                                                              |
| 4. Duo and Group                            | Not started                                    | `/duo`, `/group` are `RoutePlaceholder` pages. No `invitations` table, no workspace-creation RPCs, no realtime code. `src/app/invite/`, `src/modules/shared-finance/` contain only `.gitkeep`.                |
| 5. Splits and settlements                   | Not started                                    | No schema or code.                                                                                                                                                                                           |
| 6. Budgets and savings                      | Not started                                    | `/budgets` is a placeholder; `src/modules/budgets/`, `savings/` empty.                                                                                                                                       |
| 7. CSV import/export                        | Not started                                    | `src/modules/imports/` empty; Papa Parse not installed.                                                                                                                                                      |
| 8. Analytics and investments                | Partially implemented                          | Ledger reports (`cash_flow_by_month`, `totals_by_category`) and investment purchase/sale journals exist. No holdings, valuations, net-worth history or `/investments` page (placeholder).                    |
| 9. Bills/subscriptions                      | Not started (deferred by design)               | —                                                                                                                                                                                                            |
| 10. Production readiness                    | Not started                                    | No staging, deployment, observability or backup drill.                                                                                                                                                       |

`/overview` (the combined overview) is still a placeholder. That is expected,
because it needs shared workspaces from Phase 4.

## B. Existing architecture

### Layout

```text
money-management-claude-package/
  src/
    proxy.ts                 Next 16 middleware: session refresh + optimistic redirect only
    app/(auth)/              login, signup, forgot/reset password
    app/(app)/               signed-in shell: personal, accounts, transactions, settings (live);
                             overview, duo, group, budgets, investments (placeholders)
    app/auth/confirm/        email link handler (token hash or PKCE), safe `next` redirects
    modules/<domain>/        server actions, queries, Zod schemas, pure models
                             (auth, workspaces, accounts, transactions live; others empty)
    lib/money/paise.ts       exact INR parsing/formatting with bigint
    lib/permissions/roles.ts pure role/capability model
    lib/supabase/            browser, server (cookie), admin (service role, server-only), proxy
    config/                  Zod env validation (fails closed, never prints values), navigation
  supabase/
    migrations/              6 SQL migrations, all applied to the dev project
    tests/                   PGlite security/invariant suites + remote API suite
    templates/               auth email templates
  tests/unit, tests/e2e      Vitest and Playwright
  docs/                      product docs, ADRs 0001–0004
```

The design is a modular monolith. Server Components are the default, and
client components are limited to forms, charts, the theme and navigation.
Domain logic lives in `src/modules/*` and `src/lib/*`, outside the React
components.

### Database

- **Identity:** `profiles`, `workspaces`, `workspace_members` and
  `audit_logs`. Duo limit, owner consistency and personal-workspace rules are
  enforced by triggers, with deferred constraint triggers for owner
  consistency.
- **Ledger:** `accounts`, `payment_instruments`, `journal_entries` and
  `ledger_entries`.
  - Amounts are `BIGINT` paise between 1 and 10^15.
  - Composite foreign keys keep every line inside its own workspace.
  - A balance check runs at commit for every role.
  - Update, delete and truncate are blocked.
  - Balances are derived by the `account_balances` view, which runs with
    `security_invoker`.
- **Phase 3:** `categories` (system and custom), refunds linked by
  `refund_of` and capped, the `transactions` view (no duplicate table), and
  the reporting functions.
- **Writes:** only through `SECURITY DEFINER` RPCs. Each re-checks the
  caller's role through `private.require_workspace_role`, validates account
  types and is idempotent per `(workspace, idempotency_key)`. The API roles
  have `SELECT` only.

### Authentication flow

1. Supabase Auth (email and password) with confirmation and recovery through
   token-hash email templates.
2. Sign-in and recovery go through server actions, rate-limited by client IP
   and email hash through `consume_rate_limit`, the only use of the service
   role.
3. A trigger on `auth.users` provisions the Personal workspace;
   `ensure_personal_workspace()` is a safety net.
4. `requireUser()` uses `getUser()`, and `checkWorkspaceMembership()`
   re-verifies membership on the server. RLS is the final boundary.

### Major dependencies

Next.js 16.4.6 (Turbopack, Cache Components), React 19.3, TypeScript 5
(strict), Tailwind 4.3, shadcn/ui on Base UI, Zod 4, `@supabase/ssr` 0.12,
`supabase-js` 2.119, Recharts 3, Vitest 5, PGlite 0.6 and Playwright 1.65.

React Hook Form and Papa Parse are not installed yet. ADR 0001 defers them
to the phases that need them.

## C. Quality assessment

Every command was run on 2026-12-08 with Node 22.18.0 and npm 10.9.3.

| Check                         | Result                                                                                                                                 |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck`           | Pass, 0 errors                                                                                                                         |
| `npm run lint`                | Pass, 0 problems                                                                                                                       |
| `npm run format:check`        | Pass                                                                                                                                   |
| `npm test` (before fix)       | Pass: 261 passed, 12 skipped. The skips are the remote-only API suite.                                                                |
| `npm test` (after fix)        | Pass: 263 passed, 12 skipped. Includes 2 new regression tests.                                                                        |
| `npm run build`               | Pass                                                                                                                                   |
| `npm run test:e2e` (local)    | Pass: 54 passed, 68 skipped (signed-in tests need a dev user)                                                                          |
| `npm audit --omit=dev`        | 0 vulnerabilities                                                                                                                      |
| `test:db:remote`, `test:e2e:dev` | Not run. Both act on the dev project, and `E2E_USER_EMAIL` and `E2E_USER_PASSWORD` are missing from `.env.local`.                  |

**Local E2E:** 54 passed and 68 skipped, in 30.5 s. The skipped tests are
the signed-in projects (desktop, mobile and sign-out), which need a real dev
user. The signed-out flows all pass: route protection, auth pages,
validation and fail-closed behaviour. The signed-in suite was reported as 71
passed on 2026-11-24, but was not re-run in this audit.

### Security review

Checked and found sound:

- **RLS and grants.** RLS is enabled on every public table. API roles
  have `SELECT` only on the tables, plus column-limited `UPDATE` on their own
  profile. Private-schema functions are revoked from `public` and `anon`.
- **Hidden workspaces.** Non-members get "not authorized" or "not found",
  so a workspace's existence is never revealed.
- **Personal privacy.** Owners and admins of a shared workspace cannot read
  members' Personal workspaces; tests in `rls-isolation.test.ts` cover this.
- **Removed members** lose access immediately, also covered by tests.
- **No role elevation.** There are no client write paths for memberships.
  The role-change RPCs arrive in Phase 4 and must be tested then.
- **Service role.** It is used only in `src/modules/auth/rate-limit.ts`, is
  marked `server-only`, and ESLint blocks importing it from components or
  hooks.
- **Environment handling.** The server loader refuses `NEXT_PUBLIC_*`
  secrets and never prints values. `.env.local` is gitignored. All 5
  configured variables are set; values were not displayed.
- **Redirects.** `safeRedirectPath` blocks protocol-relative, backslash,
  encoded and control-character tricks.

Not yet applicable, because the features do not exist:

- invitation tokens
- storage buckets and signed URLs
- realtime channel scoping
- CSV validation and formula-injection escaping

Each must be designed and tested in its phase.

### Financial-correctness findings

1. **Bug (high, fixed and applied to dev 2026-12-08): idempotency-key reuse across
   targets.**
   - **Cause.** `reverse_journal` handed the key to `post_journal`, which only
     checks that the existing journal has the same event type. Reusing a key
     from the reversal of journal A to reverse journal B returned A's
     reversal id. Journal B was then marked `reversed`, with `reversed_by`
     pointing at A's reversal, and **none of B's lines were reversed**.
   - **Effect.** The UI shows B as reversed and it can no longer be reversed
     or refunded, while its amounts still count in every balance and report.
   - **Refunds.** `record_refund` had the same flaw: a reused key silently
     returned a refund of a different expense. That case is harmless to
     balances, but the caller receives the wrong id.
   - **Exposure.** The UI generates a fresh UUID per form, so ordinary use
     does not trigger it. A buggy client, or any member calling the RPC
     directly on their own journals, can.
   - **Reproduction.** New tests in `supabase/tests/transactions.test.ts`
     ("idempotency key reuse across different targets") failed before the
     fix and pass after it.
   - **Fix.** `supabase/migrations/20261208090000_idempotency_target_checks.sql`
     redefines both functions with the same signatures and grants. The retry
     branch now requires the existing journal to target the same
     original/reversed journal. No data or schema changes.
   - **Existing data.** Rows already in this state are not repaired. To find
     them:

     ```sql
     select id from journal_entries j
     where status = 'reversed'
       and not exists (
         select 1 from journal_entries r
         where r.id = j.reversed_by and r.reversal_of = j.id
       );
     ```

     Run it on the dev project before trusting historical status.
2. **Idempotency semantics (low, design note).** For every other RPC, a
   retried key with *different* arguments (for example, another amount)
   returns the original journal without error. That is the standard
   "first write wins" behaviour, but it hides client mistakes. Storing a
   request fingerprint and rejecting mismatches would be stricter. That
   choice changes RPC contracts, so I suggest an ADR rather than doing it
   silently.
3. **Verified correct by reading the code and the existing tests:**
   - card purchases (liability plus expense)
   - card payments (no second expense)
   - loan principal versus interest and fees
   - investment principal versus fees
   - transfers excluded from income and expense
   - opening balances against equity
   - refunds capped under a row lock
   - reversal blocked while active refunds exist
   - reports that sum only income and expense lines

### Missing configuration and technical debt

- **No version control.** Neither `D:\money-flow` nor the project folder is
  a git repository, so there is no history, diff or rollback. This is the
  biggest operational risk. Run `git init` and make an initial commit
  before any further work; `.gitignore` already excludes secrets and build
  output.
- **Test-user settings.** `E2E_USER_EMAIL` and `E2E_USER_PASSWORD` are not
  in `.env.local`, so the signed-in E2E suite cannot run.
- **Hosted Auth settings.** The hosted dashboard steps in the README (email
  confirmation, password policy, templates, SMTP) cannot be verified from
  the repo.
- **Stale docs.** The README project-structure block still says
  `types/database.ts` is "hand-written until generated" and that routes are
  "placeholders", although types are generated and Phase 3 routes are live.
- **Scaling.** The `transactions` view computes per-row aggregates. That is
  fine at personal scale, but revisit it with a projection or indexes if
  lists grow (ADR 0004 notes this).
- **Uncategorized lines.** Loan interest and investment fees post as
  uncategorized expense (ADR 0004 consequence).

## D. Differences from the documentation

| Doc                  | Discrepancy                                                                                                                                                                                                                                                                                  | Assessment                                                                                                        |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| DATABASE_SCHEMA §2   | `accounts` has no stored opening amount or date. Opening balances are journals.                                                                                                                                                                                                              | Intentional and better (ADR 0003): auditable, ledger-authoritative.                                               |
| DATABASE_SCHEMA §2   | No `account_links` table.                                                                                                                                                                                                                                                                    | Not needed yet; card payments take both accounts explicitly.                                                     |
| DATABASE_SCHEMA §3   | `journal_status` has no `draft`. `ledger_entries` has no `currency` or member attribution.                                                                                                                                                                                                  | Drafts were not required so far. Currency is enforced INR per workspace. **Member attribution is needed for Phase 4/5**: plan it in the Phase 4 ADR. |
| DATABASE_SCHEMA §4   | `transactions` is a view, not a table. No `attachments` table.                                                                                                                                                                                                                              | View accepted in ADR 0004 (Proposed). Attachments/receipts not started; they need Storage design.                |
| DATABASE_SCHEMA §1   | `invitations` not created.                                                                                                                                                                                                                                                                   | Phase 4.                                                                                                          |
| DATABASE_SCHEMA §5–8 | Shared finance, budgets, investments holdings and import tables are absent.                                                                                                                                                                                                                 | Phases 4–8.                                                                                                       |
| FINANCIAL_RULES §5   | The equal-split remainder rule is only "e.g. stable participant ordering".                                                                                                                                                                                                                  | Must be fixed precisely in a Phase 5 ADR before coding.                                                           |
| SECURITY §2          | "Require verified email for invitations and sensitive operations" is enforced by Supabase Confirm-email, a hosted setting, not by code.                                                                                                                                                     | Verify the dashboard setting. Phase 4 invitation acceptance should also check `email_confirmed_at`.              |
| SECURITY §8          | No account export or deletion workflow.                                                                                                                                                                                                                                                      | Not started; Phase 10 or earlier.                                                                                 |
| PRD                  | Combined overview, Duo and Group dashboards, budgets, CSV, investments and realtime are absent.                                                                                                                                                                                             | Matches the roadmap: Phases 4–8.                                                                                  |
| ARCHITECTURE         | React Hook Form and Papa Parse not installed.                                                                                                                                                                                                                                               | Deferred by ADR 0001.                                                                                             |

I found no deviation that contradicts a frozen product decision.

## E. Recommended continuation plan

**Prerequisites, in order:**

1. ~~Initialise git and commit the current tree.~~ Done 2026-12-08.
2. Review and accept Phase 3 (ADR 0004).
3. ~~Apply `20261208090000_idempotency_target_checks.sql` to the dev
   project.~~ Done 2026-12-08; see the follow-up section.
4. Add `E2E_USER_EMAIL` and `E2E_USER_PASSWORD` for a confirmed dev test
   user, then run `npm run test:e2e:dev`.

**Phase 4 (Duo and Group).** Start with an ADR, because it needs these
decisions:

- an invitation token format: 32 random bytes, stored as a SHA-256 hash
- the expiry period
- which roles can be assigned (admins may invite members only)
- member attribution on ledger lines
- pooled-account semantics
- the realtime design (Postgres Changes with RLS, or private Broadcast
  channels)
- ownership transfer and closure rules

Then build it in small, verifiable tasks:

1. **Migration: `create_shared_workspace`.** Covers Duo and Group, with an
   owner membership and an audit entry. Write PGlite tests first.
2. **Migration: member management RPCs.** `change_member_role`,
   `remove_member`, `leave_workspace`, `transfer_ownership` and
   `close_workspace`. Tests must cover:
   - no self-elevation
   - an admin cannot change an owner or another admin
   - the Duo limit
   - a removed member loses access
3. **Migration: invitations.** The `invitations` table, and
   `create_invitation`, `revoke_invitation`, `preview_invitation` and
   `accept_invitation`. Tests must cover:
   - single use
   - expiry and revocation
   - email binding
   - no role escalation
   - rate limiting
4. **Workspace switcher and context.** Replace the personal-only
   `loadPersonalLedgerContext` with an authorised workspace parameter.
   Unit and E2E tests.
5. **`/invite/[token]` acceptance page and email delivery.** Use Supabase
   Auth email or SMTP; it needs a decision.
6. **Pooled accounts and contributions.** Contributions post as transfers
   with contributor attribution, excluded from income and expense. Add
   invariant tests.
7. **Duo and Group dashboards, and the combined overview.** The overview
   must keep shared funds visibly separate.
8. **Realtime subscriptions** scoped to membership. Treat payloads as
   refresh signals only, and test the RLS-filtered delivery.
9. **Phase acceptance.** A cross-user security matrix (users A, B and C), a
   remote run, E2E, and documentation and TASKS updates.

## Follow-up: git and the dev migration (2026-12-08)

- **Git.** The project is now a git repository on `main`. `.env.local`, build
  output and the Playwright auth state are ignored. Staged files were scanned
  for keys and connection strings before the first commit. A `.gitattributes`
  keeps LF line endings for Prettier.
- **Dev project pause.** The dev project was briefly unreachable (paused for
  inactivity). You restored it.
- **Dry run.** `npm run db:push -- --dry-run` listed only
  `20261208090000_idempotency_target_checks.sql`, which confirms the other
  five migrations were already applied to this project.
- **Push.** `npm run db:push -- --yes` applied it.
- **Types.** `npm run db:types` produced no diff to `src/types/database.ts`.
- **Catalog audit.** `npm run db:inspect` reported "No problems found".
- **Remote tests.** `npm run test:db:remote` passed: 148 passed and 1 skipped
  (the local-superuser test that runs in PGlite only). This run includes the
  two new key-reuse regression tests, so the fix is verified on real
  Postgres.
- **Existing data.** A read-only check (`begin read only` … `rollback`)
  found 6 reversed journals. None lacks its matching reversal, so no
  existing data was damaged by the bug.

`npm run test:e2e:dev` is still not run, because `E2E_USER_EMAIL` and
`E2E_USER_PASSWORD` are not yet set.

## Work done during this audit

- Added two regression tests to `supabase/tests/transactions.test.ts`.
- Added `supabase/migrations/20261208090000_idempotency_target_checks.sql`,
  applied to the dev project after your approval.
- Wrote this report.
- Initialised git.

## Follow-up: Phase 4 (2026-12-08)

The continuation plan in §E was followed through Phase 4 (ADR 0005,
accepted 2026-12-08):

- Four migrations (`20261208100000`–`20261208100300`) were applied to the
  dev project with approval. `db:inspect` is clean.
- `test:db:remote` passes: 202 passed, 2 skipped. The first remote run
  failed for an environmental reason. The restored project's Realtime
  service had not created its `realtime.messages` partitions yet, so
  broadcasts were dropped. Writes did not fail, as designed. One test
  also assumed the payload had no `id`; the hosted function adds the
  message's own id. The test and the PGlite shim now match the hosted
  behaviour.
- The app layer is built on a workspace-generic scope. Status and the
  remaining acceptance items are in `docs/TASKS.md`.
