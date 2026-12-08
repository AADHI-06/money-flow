# Technical Architecture

## 1. Architecture style

Use a modular monolith with clear domain boundaries. Do not introduce
microservices for the initial product.

## 2. Stack

-   Next.js App Router and TypeScript.
-   Tailwind CSS, shadcn/ui, Lucide.
-   Supabase PostgreSQL, Supabase Auth, Supabase Realtime, Supabase
    Storage.
-   Supabase typed client and SQL migrations; no Prisma initially.
-   Zod, React Hook Form, Recharts, Papa Parse.
-   Vitest and Playwright.
-   Vercel deployment.

## 3. High-level components

1.  Presentation: responsive Next.js routes, layouts, accessible
    components.
2.  Application services: use cases for transactions, workspaces,
    accounts, imports, splits, settlements.
3.  Domain layer: money types, ledger rules, balance calculation, split
    allocation, permissions.
4.  Data access: typed Supabase clients and narrowly scoped SQL/RPC
    operations.
5.  Database: PostgreSQL tables, constraints, indexes, RLS, triggers
    only where justified, migrations.
6.  Realtime: workspace-scoped change notifications followed by
    authorized data refresh.
7.  Storage: private receipt/attachment bucket with signed access.

## 4. Data flow

-   Browser submits validated form.
-   Server validates payload and authenticated identity.
-   Server checks workspace membership and role.
-   Server calls a transaction-safe database function or performs an
    atomic transaction.
-   Database constraints and RLS enforce invariants.
-   Audit event is recorded.
-   Realtime notification informs authorized workspace members.
-   Clients refresh authoritative data.

## 5. Suggested source structure

``` text
src/
  app/
    (auth)/
    (app)/
    api/
    invite/
  components/
    ui/
    layout/
    dashboard/
    transactions/
    accounts/
    workspaces/
    charts/
  modules/
    auth/
    workspaces/
    accounts/
    ledger/
    transactions/
    shared-finance/
    budgets/
    savings/
    analytics/
    investments/
    imports/
    notifications/
  lib/
    supabase/
    validation/
    money/
    permissions/
    dates/
  hooks/
  types/
  config/
supabase/
  migrations/
  seed.sql
  tests/
docs/
tests/
```

## 6. Server/client boundary

-   Prefer Server Components for read-oriented pages.
-   Use Client Components only for interactivity, forms, charts, and
    realtime subscriptions.
-   Never include service-role keys or privileged server code in client
    bundles.
-   Keep domain calculations in testable pure functions or trusted
    database functions.
-   Do not trust client-calculated balances.

## 7. Data and consistency

-   PostgreSQL is the source of truth.
-   Financial writes are atomic.
-   Posted ledger rows are immutable; corrections use reversals.
-   Use idempotency keys for retryable write operations.
-   Realtime events are hints to refresh data, not authoritative balance
    payloads.
-   Use database constraints for unique membership, invitation token
    use, balanced journals, and valid account/workspace relationships.

## 8. Deployment environments

-   Local development.
-   Staging/preview with separate Supabase project.
-   Production with separate Supabase project.
-   Never run destructive migrations against production from a local
    default command.
-   Secrets configured in deployment environment, not source control.

## 9. Architecture decision records

Material changes to database, accounting semantics, auth, workspace
access, or deployment require an ADR in `docs/decisions/` with context,
decision, alternatives, consequences, and migration plan.
