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
-   [ ] Phase 4: Duo and Group (ADR 0005, **Proposed**; waiting for
    approval and answers to Q1–Q3 before any code):
    1. [ ] Migration: enum values (`contribution`, `member_contribution`,
       `contribution_to_shared`).
    2. [ ] Migration and PGlite tests: `create_shared_workspace`,
       `update_workspace`, `transfer_ownership`, `close_workspace`,
       `leave_workspace`, member directory.
    3. [ ] Migration and tests: `change_member_role`, `remove_member`.
       Test no self-elevation, rank rules and the Duo limit.
    4. [ ] Migration and tests: `invitations` table and RPCs. Test single
       use, expiry, revocation, email binding, confirmed email, the Duo
       limit with pending invitations, and concurrent acceptance.
    5. [ ] Workspace switcher and a workspace-generic ledger context. Add
       `/duo`, `/group` and `/spaces/[id]` routes, members and settings
       pages.
    6. [ ] `/invite/[token]` preview and accept or decline, with rate
       limits and delivery per Q1.
    7. [ ] Migration and tests: `ledger_entries.member_id`,
       `record_contribution`, `reverse_contribution` and
       `contributions_by_member`. Include invariant tests: no income or
       expense, both sides balanced, pair reversal.
    8. [ ] Shared dashboard and combined `/overview` with separated
       totals.
    9. [ ] Migration and tests: realtime policy and notification
       triggers; client refresh component.
    10. [ ] Acceptance: A/B/C security matrix, `test:db:remote`, two-user
        E2E, and doc updates.
-   [ ] Duo and Group workspaces.
-   [ ] Email and link invitations.
-   [ ] Pooled accounts and contributions.
-   [ ] Expense splitting and settlements.
-   [ ] Realtime shared updates.
-   [ ] Budgets and savings.
-   [ ] CSV import/export.
-   [ ] Analytics and manual investments.

## Release

-   [ ] Security review.
-   [ ] Accessibility review.
-   [ ] Backup/restore test.
-   [ ] Staging acceptance.
-   [ ] Production deployment.
