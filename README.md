# Money Management Platform

A responsive personal and collaborative finance-management web
application supporting private Personal workspaces, two-person Duo
workspaces, and multi-member Group workspaces.

## Product scope

- Personal finance tracking
- Duo and Group pooled accounts
- Shared expense splitting and settlements
- Bank and in-hand cash balances
- UPI/debit card payment-method metadata linked to bank accounts
- Credit cards, loans, investments and liabilities
- Budgets, savings goals and analytics
- Manual transactions and CSV import
- Near-real-time shared workspace updates
- Role-based membership and secure invitations

AI features are explicitly excluded. Bills and subscriptions are planned
for a later phase.

## Frozen financial definitions

- Available balance = bank balances + in-hand cash.
- Net worth = bank + cash + investment assets − liabilities.
- UPI and debit cards are not independent money balances.
- Currency is INR; store amounts in integer paise.
- Credit card purchases create liabilities; bill payment is not a
  second expense.

## Technology

Next.js App Router, TypeScript, Tailwind CSS, shadcn/ui, Supabase
PostgreSQL/Auth/Realtime/Storage, Zod, React Hook Form, Recharts, Papa
Parse, Vitest and Playwright.

Installed versions: Next.js 16.4 (Turbopack, Cache Components), React 19.3,
TypeScript 5 (strict), Tailwind CSS 4.3, shadcn/ui (Base UI primitives,
`base-nova` style), Lucide, next-themes, Zod 4, `@supabase/ssr` +
`@supabase/supabase-js`, Supabase CLI 3, Vitest 5, PGlite (database tests),
Playwright 1.65. React Hook Form, Recharts and Papa Parse are added in the
phases that first need them. See `docs/decisions/`.

## Prerequisites

- Node.js 22 LTS (`>=22.12`; see `.nvmrc`)
- npm 10+ (the repository uses `package-lock.json`)
- The Supabase project (hosted, free plan). There is one: the live site and
  `npm run dev` share it (ADR 0011), so local testing is real use.
  Deployment and backups: `docs/OPERATIONS.md`.

## Getting started

```bash
npm ci                          # install exact locked dependencies
cp .env.example .env.local      # then fill in values (see below)
npm run dev                     # http://localhost:3000 → /overview → /login
```

Without valid Supabase settings, every app route returns
`503 Service is not configured`. It fails closed, and the response never
contains configuration values.

### Supabase setup

1. In `.env.local`, fill in the project's settings:
   - the project URL (`https://<ref>.supabase.co`, not the `/rest/v1`
     endpoint)
   - the anon or publishable key, and the service-role or secret key
   - `SUPABASE_DB_URL`: the Session pooler URI, with your database password
     filled in. Special characters in the password are encoded
     automatically.
2. Apply the migrations:
   ```bash
   npm run db:backup                # always first, once there is data
   npm run db:push -- --dry-run     # shows what would be applied
   npm run db:push -- --yes         # applies supabase/migrations/*
   ```
   `scripts/supabase-db.mjs` runs the Supabase CLI without exposing the
   connection string in any output. Every database script checks the
   project fingerprint in `scripts/db-project.json` first.
3. In the dashboard, under **Authentication**:
   - Enable **Confirm email**. Set the minimum password length to 10 and
     require letters and digits.
   - Set **Site URL** to the deployed app URL, and add
     `https://<app>.vercel.app/**` and `http://localhost:3000/**` to the
     redirect URLs.
   - Replace the **Confirm signup** and **Reset password** email templates
     with `supabase/templates/confirmation.html` and `recovery.html`. They
     use token-hash links, which work across devices.
   - Set up Gmail SMTP (`docs/OPERATIONS.md`). The built-in sender only
     delivers to members of your Supabase organisation.
4. After any migration:
   - regenerate the database types with `npm run db:types`
   - verify with `npm run db:inspect` and `npm run test:db:remote` (see
     below)

`supabase/config.toml` is not used by the hosted project; the dashboard
settings above mirror it.

### Environment variables

| Variable                        | Exposure         | Purpose                                                                 |
| ------------------------------- | ---------------- | ----------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`      | Browser + server | Supabase project URL                                                    |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser + server | Public anon key (all access goes through RLS)                           |
| `NEXT_PUBLIC_APP_URL`           | Browser + server | Canonical app URL, used in email links                                  |
| `SUPABASE_SERVICE_ROLE_KEY`     | **Server only**  | Bypasses RLS. Rate limiter, data export, account deletion, health check |

Validation lives in `src/config/env.schema.ts` (Zod).

- Variables are validated at request time, never during `next build`.
- Validation errors name the variable but never print its value.
- The server loader refuses to start if a secret-looking variable
  (`*SERVICE_ROLE*`, `*SECRET*`, `*PRIVATE*`) uses the `NEXT_PUBLIC_` prefix.
- `NEXT_PUBLIC_*` values are inlined at build time, so rebuild after changing
  them.

## Scripts

| Command                    | What it does                                                       |
| -------------------------- | ------------------------------------------------------------------ |
| `npm run dev`              | Development server (Turbopack)                                     |
| `npm run build`            | Production build (includes TypeScript check)                       |
| `npm run start`            | Serve the production build                                         |
| `npm run lint`             | ESLint (Next.js core-web-vitals + TypeScript rules)                |
| `npm run typecheck`        | Generate route types, then `tsc --noEmit`                          |
| `npm run format`           | Prettier write (with Tailwind class sorting)                       |
| `npm run format:check`     | Prettier check                                                     |
| `npm test`                 | All Vitest suites: unit and database security tests                |
| `npm run test:unit`        | Unit tests only                                                    |
| `npm run test:db`          | Migrations and RLS/security tests in in-process PostgreSQL         |
| `npm run test:watch`       | Vitest in watch mode                                               |
| `npm run test:e2e:install` | Download the Playwright Chromium browser (once)                    |
| `npm run test:e2e`         | Builds into `.next-e2e/` and runs Playwright on port 3210          |
| `npm run check`            | format:check, lint, typecheck, and all Vitest suites               |
| `npm run db:push`          | Apply migrations (`--dry-run`, `--yes`)                            |
| `npm run db:backup`        | Save all data to `backups/` (git-ignored); no Docker needed        |
| `npm run db:restore`       | Load a backup into an empty project (`<file> --yes`)               |
| `npm run db:types`         | Regenerate `src/types/database.ts` from the database               |
| `npm run db:inspect`       | Read-only audit of RLS, grants, and functions                      |
| `npm run test:db:remote`   | Security tests and API checks on the hosted database (rolled back) |
| `npm run test:e2e:dev`     | Full E2E, including signed-in tests, on the hosted database        |

### Database security tests

`npm run test:db` applies every migration to **PGlite**, an in-process
PostgreSQL that needs no Docker or network. It first loads a minimal
Supabase stand-in (`supabase/tests/supabase-shim.sql`) with the `auth`
schema, the `anon`, `authenticated` and `service_role` roles, and
Supabase's default grants. The tests then run the security matrix from
`docs/SECURITY.md` §9 as the real API roles, with JWT claims.

`npm run test:db:remote` runs the same suite against the **hosted
database** (`SUPABASE_DB_URL`), after a migration:

- Each test file runs inside one transaction that is rolled back, so
  nothing persists.
- It also runs `supabase/tests/api.remote.test.ts`, which goes through
  Supabase Auth and the REST API as two synthetic users
  (`rls-api-a@example.test`, `rls-api-b@example.test`).
- Those users are reused across runs and see only their own empty
  workspaces.

`npm run db:inspect` prints RLS flags, API-role grants, function privileges,
and policies. It fails if any of them is broader than intended.

### E2E tests

`npm run test:e2e` builds a separate bundle with placeholder Supabase
settings, so it never touches `.next/` or any real project. Signed-out
flows run in full: route protection, auth pages, validation, and
fail-closed behaviour.

`npm run test:e2e:dev` runs everything, including the signed-in tests,
against the hosted database and the test user in `.env.local`. That is the
live database, so run it when checking a release, not routinely. The tests
write only inside the test user's own workspaces:

- The test user signs in once (`tests/e2e/auth.setup.ts`) and the session is
  reused, which keeps the run under the app's own sign-in rate limit.
- The sign-out test runs last, because signing out revokes the user's
  sessions.
- Concurrency is capped at 2 workers for remote runs.

## Project structure

```text
src/
  proxy.ts            Session refresh + optimistic route gating (not the auth boundary)
  app/
    (app)/            Signed-in app shell and routes (Settings is live; others are placeholders)
    (auth)/           login, signup, forgot-password, reset-password
    auth/confirm/     Email link handler (token hash or PKCE code)
    layout.tsx        Root layout: fonts, theme provider, metadata
    not-found.tsx global-error.tsx
  components/
    ui/               shadcn/ui primitives (generated; edit sparingly)
    layout/           App shell, sidebar, header, user menu, workspace indicator
    auth/ forms/ settings/ common/ dashboard/
  config/             env schema and loaders, navigation, app constants
  modules/
    auth/             Server actions, session (requireUser), schemas, rate limiting
    workspaces/       Workspace queries and membership authorization
    …                 Other domain modules stay empty until their phase
  lib/
    supabase/         client.ts, server.ts, admin.ts (service role), proxy.ts
    auth/             Safe redirects, route classification
    permissions/      Role and capability model (pure functions)
  types/database.ts   Supabase types (hand-written until generated)
supabase/
  migrations/         SQL migrations: the source of truth for schema and RLS
  tests/              PGlite security tests and Supabase shim
  templates/          Auth email templates
  config.toml         Local Supabase stack configuration
tests/
  unit/               Vitest
  e2e/                Playwright
docs/
  decisions/          Architecture decision records
```

### Authorization layers

1. **`src/proxy.ts`** refreshes the session and redirects signed-out
   visitors to `/login`. It is a convenience only, not a security boundary.
2. **Server code** checks access before touching workspace data:
   - `requireUser()` calls Supabase `getUser()`, which rejects revoked
     sessions.
   - `checkWorkspaceMembership()` / `requireWorkspaceMembership()` verify
     membership. Non-members get "not found", so a workspace's existence is
     not revealed.
3. **PostgreSQL RLS and grants** are the final boundary. Clients can read
   only their own profile and the workspaces where they are an active member.
   They cannot write workspaces, memberships, or audit logs at all; those
   writes happen only in trusted `SECURITY DEFINER` functions.

### Supabase clients

- `@/lib/supabase/client` is for Client Components. It uses the anon key, so
  RLS applies.
- `@/lib/supabase/server` is for Server Components, Server Actions, and Route
  Handlers. It acts as the signed-in user via cookies, so RLS applies. Marked
  `server-only`.
- `@/lib/supabase/admin` is the service-role client and **bypasses RLS**:
  - Marked `server-only`; ESLint blocks importing it from `src/components`
    and `src/hooks`.
  - Its only current use is the auth rate limiter.

## Development status

- **Phase 1 (identity and security)** is accepted.
- **Phase 2 (accounts and ledger)** is accepted. The accounting model is in
  ADR 0003.
- **Phase 3 (personal transactions and dashboard)** is accepted (2026-12-08). It covers:
  - recording every event type from the UI (expense, income, transfer, card
    payment, loans, investments)
  - built-in and custom categories
  - search, filters and pagination
  - transaction detail with ledger lines, capped partial refunds, and
    reversal
  - the Personal dashboard: monthly cash flow, a 6-month chart, category
    breakdown and recent activity

  Details are in ADR 0004.

- **Phase 4 (Duo and Group)** is built and accepted (2026-12-08, ADR 0005). The two-user E2E is still open.
  It covers:
  - creating Duo and Group spaces, renaming, transferring ownership,
    leaving and closing (closed spaces stay readable)
  - members and roles with rank rules, and single-use invitation links
    that you copy and send yourself
  - pooled shared accounts and the full ledger inside each space
  - contributions, optionally from one of your Personal accounts (both
    sides recorded and reversed together; never income)
  - a dashboard per space, a workspace switcher and a combined overview
    with no cross-workspace totals
  - near-real-time refresh over private Realtime Broadcast channels

- **Phase 5 (splits and settlements)** is built and accepted (2026-12-09,
  ADR 0006). The two-person settle-up E2E is still open. It covers:
  - splitting an expense one member paid personally: equally, by exact
    amounts, percentages or shares, with deterministic paise rounding shown
    before saving
  - member balances and who owes whom, derived from the records
  - partial and full settlements, each party optionally recording their
    own Personal side (never income or expense)
  - reversal of split expenses (both sides) and settlements

- **Phase 6 (budgets and savings goals)** is built and accepted (2026-12-09,
  ADR 0007). It covers:
  - monthly and one-off budgets, Personal and shared, with an overall limit
    and category limits (a main category includes its subcategories)
  - used, remaining and utilization worked out from expense lines only, so
    transfers, contributions, savings, card bill payments, loan principal and
    investment purchases never count; states shown in words
  - savings goals with a target, an optional date and the monthly amount
    needed; deposits and withdrawals are transfers (or, into a shared goal,
    a contribution from your own Personal account)
  - Budgets and Savings pages for Personal and each space, and dashboard cards

- **Phase 7 (CSV import and export)** is built and accepted (2026-12-09,
  ADR 0008). It covers:
  - a statement import wizard: choose the account and a UTF-8 CSV (up to 1 MB
    and 2,000 rows), match columns (one signed amount or separate money out
    and money in columns, a chosen date format, Indian number grouping,
    Dr/Cr), then review every row
  - rows checked on the server and again in the database, with the reason for
    every rejected row; possible duplicates start as Skip, and re-importing a
    file shows a warning
  - each row imported as an expense, income, transfer or card payment through
    the existing posting functions, all in one transaction: if any row fails,
    nothing is posted
  - undoing a whole import in one step (reversals, history kept)
  - a transactions CSV export per workspace and date range, with spreadsheet
    formulas escaped; only owners and admins import, every member can export

- **Phase 8 (analytics and manual investments)** is built and accepted
  (2026-12-09, ADR 0009). It covers:
  - holdings inside investment accounts (asset class, units to 6 decimal
    places, cost); buying moves money into the investment and only fees
    are spending; selling costs the units at their average cost and books a
    realized gain or loss; dividends and interest are income into a bank or
    cash account; unit adjustments for bonus issues and splits
  - your own valuations, kept as estimates beside the ledger (which stays at
    cost), giving unrealized gains and net worth at market value
  - an Analytics page per workspace: this month, last month, this financial
    year, the last 12 months or custom dates, grouped by day, week, month or
    year; income, expenses, cash flow and realized gains, compared with the
    previous period and the same period last year; breakdowns by category
    and by account; net worth month by month; CSV export of each report
  - a "Matches your ledger" check on every report, and the same totals
    checked against the ledger in database tests
  - net worth at market value and this month's cash flow on dashboards and
    on each section of the combined overview (never added together)

  See `docs/TASKS.md`.

- **Phase 10 (production readiness)** is in progress (ADR 0010, with
  hosting simplified to free tiers by ADR 0011). Built:
  - one Supabase project for the live site; every database script checks
    its recorded fingerprint first
  - `npm run db:backup` / `db:restore`, Docker-free and tested end to end
  - GitHub Actions CI (format, lint, types, tests, build, audit, signed-out
    E2E, secret scan) and a daily keep-alive that stops the free database
    pausing
  - security headers (CSP, HSTS and others), rate-limited exports, a public
    `/api/health` that checks the database, and allowlist-only logging
  - Settings → Download my data (ZIP of CSVs) and Delete my account
  - automated WCAG 2.2 AA checks on every page
  - installing the app to an iPhone or Android home screen

  Deployment on Vercel Hobby and Supabase Free: see `docs/OPERATIONS.md`.

### Money handling

- Amounts are integer paise (`bigint` in TypeScript, `BIGINT` in
  PostgreSQL).
- `src/lib/money/paise.ts` parses user input exactly and formats INR with
  Indian grouping.
- Balances come from the `account_balances` view as text. RPC arguments go
  through `paiseToRpc`, which refuses values that could lose precision.

## Documentation

See `docs/` for product requirements, architecture, data model,
security, financial rules, roadmap, and testing strategy.

## Security

Never commit `.env.local`, credentials, service-role keys, real bank
exports, or real personal financial data. The application does not
connect to banks or execute payments in its initial scope.
