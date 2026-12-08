# Development Roadmap

## Phase 0 --- Foundation

-   Inspect repository and environment.
-   Create Next.js project foundation.
-   Establish formatting, linting, strict TypeScript, tests.
-   Create Supabase clients and environment validation.
-   Create documentation and initial migrations.
-   Acceptance: clean install, lint, typecheck, tests, build.

## Phase 1 --- Identity and security

-   Auth flows and profiles.
-   Personal workspace provisioning.
-   Workspace/member schema.
-   RLS and authorization helpers.
-   Security tests with multiple users.
-   Acceptance: no cross-user or cross-workspace access.

## Phase 2 --- Accounts and ledger

-   Account types and opening balances.
-   Payment instruments linked to bank accounts.
-   Ledger posting/reversal.
-   Available balance and net worth calculations.
-   Credit-card and loan semantics.
-   Acceptance: accounting invariants pass.

## Phase 3 --- Personal transactions and dashboard

-   Manual transactions.
-   Categories.
-   Search/filter.
-   Personal dashboard and charts.
-   Acceptance: end-to-end personal workflows pass.

## Phase 4 --- Duo and Group

-   Create workspaces.
-   Invitations and role management.
-   Pooled accounts and contributions.
-   Realtime subscriptions.
-   Acceptance: role and workspace isolation tests pass.

## Phase 5 --- Splits and settlements

-   Equal, exact, percentage, custom splits.
-   Member balances.
-   Partial/full settlements.
-   Acceptance: split arithmetic and settlement invariants pass.

## Phase 6 --- Budgets and savings

-   Personal/shared budgets.
-   Savings goals and contributions.
-   Acceptance: transfers/contributions excluded from consumption
    expense.

## Phase 7 --- CSV

-   Upload, mapping, preview, validation, duplicate review, commit,
    export.
-   Acceptance: malformed and duplicate data handled safely.

## Phase 8 --- Analytics and investments

-   Cash flow, categories, net worth, comparisons.
-   Manual investment holdings and transactions.
-   Acceptance: reports reconcile to ledger.

## Phase 9 --- Bills/subscriptions

-   Implement only after MVP approval.

## Phase 10 --- Production readiness

-   Security review.
-   Performance and accessibility review.
-   Backup/restore drill.
-   Observability.
-   Staging acceptance and production deployment.

Each phase requires a written plan, tests, acceptance review, and task
status update before proceeding.
