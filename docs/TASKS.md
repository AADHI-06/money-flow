# Initial Task Backlog

## Foundation

Phase 0 implemented 2026-11-24. Awaiting acceptance review.

-   [x] Inspect repository and runtime.
-   [x] Scaffold Next.js App Router + TypeScript.
-   [x] Configure Tailwind and shadcn/ui.
-   [x] Configure linting, formatting, strict TypeScript.
-   [x] Configure Vitest and Playwright.
-   [x] Add environment validation and `.env.example`.
-   [x] Configure Supabase clients.
-   [x] Create initial documentation and ADR directory.
-   [x] Responsive app shell (sidebar / sheet / bottom nav), light/dark theme.
-   [x] Placeholder routes with loading, error, and not-found states.
-   [ ] Initial migrations. Deferred to Phase 1 by instruction: no tables in
    Phase 0. `supabase/migrations/` exists and is empty.

## Security and identity

Phase 1 implemented 2026-11-24. Awaiting acceptance review. See ADR 0002.

-   [x] Implement Supabase Auth flows: sign-up, email confirmation, sign-in,
    sign-out, password recovery and reset, with rate limiting.
-   [x] Provision Personal workspace idempotently (signup trigger +
    `ensure_personal_workspace()`).
-   [x] Create workspace and membership migrations, with invariants
    enforced in the database.
-   [x] Implement RLS policies and minimal grants. Clients have no direct
    writes to workspaces or memberships.
-   [x] Add authorization tests: 66 PGlite security tests, plus unit and E2E
    tests.
-   [x] Profiles and preference management (Settings).
-   [x] Authorization helpers (`lib/permissions`, `requireWorkspaceMembership`).
-   [x] Verify migrations and RLS against a real Supabase database
    (dev project, 2026-11-24). Results:
    - 65 security tests pass on real Postgres; 1 needs the local superuser
      and runs in PGlite only.
    - 9 API-level checks pass through Supabase Auth and PostgREST.
    - The `db:inspect` catalog audit is clean.
-   [x] Run the signed-in E2E suite against the dev project: 71 passed.
-   [x] Replace hand-written `src/types/database.ts` with generated types.

## Financial foundation

Phase 2 implemented 2026-11-25. Awaiting acceptance review. See ADR 0003.

-   [x] Implement money/paise utilities (`src/lib/money/paise.ts`: exact
    parsing, Indian formatting, safe DB/RPC boundary).
-   [x] Implement ledger schema and posting RPCs. These are typed functions
    for each event, with reversal and reconciliation. Balancing is enforced at
    commit.
-   [x] Implement account model: account types, opening-balance journals,
    archive, and UPI/debit-card instruments linked to bank accounts.
-   [x] Implement available balance and net worth, in
    `src/modules/accounts/model.ts` and the `account_balances` view.
-   [x] Test transfers, credit cards, loans, investments: 47 database
    invariant tests, run locally and on the dev project, plus 34 unit tests
    and API and E2E checks.
-   [x] Accounts UI (list, add, archive, link payment methods) and real
    dashboard metrics.

## Core product

-   [x] Personal transaction management (Phase 3, accepted 2026-12-08;
    ADR 0004):
    - manual entry of all event types
    - categories and subcategories, built-in and custom
    - search, filters and pagination
    - detail view with ledger lines, capped partial refunds, and reversal
      with a reason
-   [x] Personal dashboard: available balance and net worth, this month's
    income, expenses and net, a 6-month chart with a table alternative,
    category breakdown, recent transactions, and mobile quick-add.
-   [x] Handover audit (2026-12-08, `docs/PROJECT_HANDOVER_AUDIT.md`). Fixed
    idempotency-key reuse in `reverse_journal`/`record_refund`
    (`20261208090000_idempotency_target_checks.sql`, applied to dev).
-   [x] Phase 4: Duo and Group (ADR 0005, accepted 2026-12-08). Built and
    accepted 2026-12-08:
    1. [x] Migration: enum values (`contribution`, `member_contribution`,
       `contribution_to_shared`).
    2. [x] Migration and PGlite tests: `create_shared_workspace`,
       `update_workspace`, `transfer_ownership`, `close_workspace`,
       `leave_workspace`, member directory.
    3. [x] Migration and tests: `change_member_role`, `remove_member`.
       Test no self-elevation, rank rules and the Duo limit.
    4. [x] Migration and tests: `invitations` table and RPCs. Test single
       use, expiry, revocation, email binding, confirmed email, the Duo
       limit with pending invitations, and concurrent acceptance.
    5. [x] Workspace switcher and a workspace-generic ledger context
       (`loadScope`, `loadLedgerContext`). `/duo`, `/group` and
       `/spaces/[id]` routes (dashboard, accounts, transactions,
       categories, contributions, members, settings).
    6. [x] `/invite/[token]` preview and accept or decline: copy-link
       delivery (Q1), `no-referrer`, invitation rate limits, and `next`
       kept through sign-in and sign-up.
    7. [x] Migration and tests: `ledger_entries.member_id`,
       `record_contribution`, `reverse_contribution` and
       `contributions_by_member`, with invariant tests (no income or
       expense, both sides balanced, pair reversal). Contribution form and
       reversal in the UI.
    8. [x] Shared dashboard (pooled balances, monthly flow, contributions
       by member) and combined `/overview` with a separate card per
       workspace and no cross-workspace totals.
    9. [x] Migration and tests: realtime policy and notification
       triggers; client refresh component (private channel, debounced
       refresh, refresh on reconnect).
    10. [x] Acceptance:
        - [x] `test:db:remote` passes.
        - [x] Single-user shared-space E2E.
        - [ ] Two-user E2E (open follow-up; accepted without it). Needs
          `E2E_USER2_EMAIL` and `E2E_USER2_PASSWORD` for a second
          confirmed dev user.
        - [x] Acceptance review (accepted 2026-12-08).
-   [x] Duo and Group workspaces (Phase 4).
-   [x] Link invitations (Phase 4; email delivery deferred, ADR 0005 Q1).
-   [x] Pooled accounts and contributions (Phase 4).
-   [x] Phase 5: splits and settlements (ADR 0006, accepted 2026-12-08 with
    Q1–Q4 as recommended):
    1. [x] Split allocation in TypeScript (`src/lib/money/splits.ts`) with a
       shared fixture (`tests/fixtures/split-allocation.json`) and
       property tests.
    2. [x] Migrations:
       `20261208110000_split_enums.sql`,
       `20261208110100_splits_and_settlements.sql` (`expense_splits`,
       `split_participants`, `settlements`, `private.allocate_split`,
       `record_split_expense`, `reverse_split_expense`, `member_balances`,
       `pairwise_balances`, `record_settlement`, `link_settlement_account`,
       `reverse_settlement`; `reverse_journal` and `record_refund` refuse
       split expenses).
    3. [x] PGlite tests (`supabase/tests/splits.test.ts`): fixture parity,
       authorization, idempotency, immutability, balance invariants,
       settlements, corrections, privacy, realtime.
    4. [x] Migrations applied to dev with approval (2026-12-08);
       `test:db:remote` and `db:inspect` checked.
    5. [x] App layer: `/spaces/[id]/splits/new` (split editor with live
       preview), `/spaces/[id]/balances` (balances, settle up, history,
       link and reverse), dashboard split card with "your share this
       month", split breakdown and split reversal on the transaction
       detail, Personal labels, close and leave warnings.
    6. [x] Acceptance (accepted 2026-12-09):
        - [x] `test:db:remote` for splits and `db:inspect`.
        - [x] Single-user splits E2E and the full E2E suite.
        - [ ] Two-person split and settle-up E2E (open follow-up; needs
          `E2E_USER2_EMAIL` and `E2E_USER2_PASSWORD`).
-   [x] Expense splitting and settlements (Phase 5).
-   [x] Realtime shared updates (Phase 4).
-   [x] Budgets and savings (Phase 6, accepted 2026-12-09).
    -   [x] ADR 0007 accepted (2026-12-09, Q1–Q5 as recommended).
    -   [x] Migration `20261209090000_budgets_and_savings.sql` and DB tests (19, local).
    -   [x] Migration applied to dev with approval (2026-12-09);
        remote DB tests (19) and `db:inspect` checked.
    -   [x] App layer: `/budgets`, `/savings` and the same under
        `/spaces/[id]`, budget create/edit/archive, goal create/edit,
        deposit (space or Personal account), withdraw, complete, archive,
        history; dashboard Budgets and Savings goals cards; space tabs.
    -   [x] Unit tests (`tests/unit/budgets.test.ts`) and E2E
        (`tests/e2e/budgets-savings.spec.ts`).
    -   [x] Acceptance review (accepted 2026-12-09).
-   [x] CSV import/export (Phase 7, accepted 2026-12-09).
    -   [x] ADR 0008 accepted (2026-12-09, Q1–Q6 as recommended).
    -   [x] Papa Parse installed.
    -   [x] Migration `20261209120000_csv_imports.sql` and DB tests (13, local).
    -   [x] Migration applied to dev (2026-12-09); remote DB tests 13/13; `db:inspect` clean; types regenerated.
    -   [x] Import wizard, export route, UI, unit tests (40) and E2E (7, dev).
    -   [x] Acceptance review (accepted 2026-12-09).
-   [x] Analytics and manual investments (Phase 8, accepted 2026-12-09).
    -   [x] ADR 0009 accepted (2026-12-09, Q1–Q6 as recommended).
    -   [x] Migration `20261209130000_investments_and_analytics` applied to dev (2026-12-09); DB tests pass locally and on dev; inspector clean.
    -   [x] App layer: `/investments` (holdings, buy, sell, income, valuations, unit adjustments, archive), `/analytics` (ranges, groupings, comparisons, category and account breakdowns, net worth, CSV export) and the same under `/spaces/[id]`; dashboard and combined overview additions; space tabs; navigation.
    -   [x] Unit tests (`tests/unit/investments.test.ts` 14, `tests/unit/analytics.test.ts` 8) and E2E (`tests/e2e/investments-analytics.spec.ts` 7, dev).
    -   [x] Acceptance review (accepted 2026-12-09).

## Release

-   [x] ADR 0010 (Phase 10 production readiness) accepted (2026-12-09, Q1–Q8 as recommended).
-   [x] Install to the iPhone/Android home screen (manifest, icons, iOS metadata, safe areas).
-   [x] ADR 0011 (free-tier hosting on one environment) accepted (2026-12-19): Vercel Hobby, Supabase Free, Gmail SMTP; no staging, Resend, Sentry or paid uptime.
-   [x] One fingerprint-checked database project (`scripts/db-project.mjs`).
-   [x] CI workflow; daily keep-alive workflow (`/api/health` runs a real query).
-   [x] Security headers, export rate limits, `/api/health`, `logEvent` logging.
-   [x] Download my data and Delete my account (app layer, unit and E2E tests).
    -   [x] Migration `20261209150000_account_deletion` written; DB tests pass on PGlite.
    -   [x] Applied (2026-12-09); types regenerated (unchanged); remote DB tests and deletion E2E pass.
-   [x] Automated accessibility checks (WCAG 2.2 AA) and fixes.
-   [x] Docker-free backup and restore (`npm run db:backup`, `db:restore`), round-trip tested.
-   [x] Test data backed up, removed, restored as a drill (byte-identical) and removed again (2026-12-19). The live database holds only the schema and the 28 system categories; `db:inspect` clean.
-   [ ] Vercel project, environment variables, Supabase URL settings, Gmail SMTP, `APP_URL` variable (`docs/OPERATIONS.md` → First deployment).
-   [ ] Security review items for the first Vercel build (`docs/SECURITY_REVIEW.md`).
-   [ ] Smoke test on the live site, including iPhone home-screen install.
-   [ ] Manual accessibility pass (keyboard, screen reader).
