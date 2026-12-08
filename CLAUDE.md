# CLAUDE.md --- Money Management Platform

## 1. Project mission

Build a production-quality, responsive personal and collaborative
money-management web application for independent users and their shared
financial spaces. The product supports Personal, Duo, and Group
workspaces. AI features are explicitly out of scope.

Read `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DATABASE_SCHEMA.md`,
`docs/FINANCIAL_RULES.md`, and `docs/SECURITY.md` before implementing or
changing financial functionality.

## 2. Product decisions --- frozen

-   Platform: responsive web application, usable on desktop and mobile
    browsers.
-   Users: multiple independent users; each has a private Personal
    workspace and may join multiple shared workspaces.
-   Workspace types: Personal, Duo (two members), Group (multiple
    members).
-   Shared finance supports both pooled shared accounts and expense
    splitting.
-   Roles: Owner, Admin, Member.
-   Invitations: email invitation and secure invitation link.
-   Currency: INR only. Store money as integer paise (`BIGINT`), never
    floating point.
-   Main available balance: bank balances + in-hand cash balances.
-   Net worth: bank + cash + investment assets − liabilities.
-   Dashboard: separate Personal, Duo, and Group dashboards plus a
    combined overview.
-   UPI and debit cards are payment methods/access instruments linked to
    bank accounts, not independent balances. A genuine stored-value
    wallet may be represented as a separate asset account only if
    explicitly configured as such.
-   Transaction entry: manual entry and CSV import with column mapping.
-   Investments: manual tracking only.
-   Shared updates: near-real-time.
-   Design: minimalist premium design, responsive, light/dark themes.
-   AI assistant, AI-generated insights, predictions, and AI
    integrations are excluded.
-   Bills/subscriptions are later-phase functionality, not a blocker for
    the initial MVP.

## 3. Engineering principles

1.  Preserve financial correctness over UI convenience.
2.  Enforce authorization on the server and in PostgreSQL RLS; never
    rely on hiding UI elements.
3.  Treat each workspace as a security boundary.
4.  Keep personal data private unless the user explicitly shares it
    through a supported feature.
5.  Use a modular monolith. Do not introduce microservices without an
    approved architecture decision.
6.  Keep modules cohesive and avoid unrelated cross-module edits.
7.  Use strict TypeScript. Avoid `any`; explain unavoidable exceptions.
8.  Validate all untrusted inputs at the boundary with Zod or database
    constraints.
9.  Use atomic database transactions for multi-row financial operations.
10. Maintain migrations, tests, and documentation alongside
    implementation.
11. Never fabricate successful test, build, deployment, or migration
    results.
12. Never commit secrets, real personal financial data, or service-role
    credentials.

## 4. Financial correctness rules

-   Store INR as integer paise using PostgreSQL `BIGINT` and TypeScript
    `bigint` or safe integer representations with explicit conversion
    boundaries.
-   Never use JavaScript floating-point arithmetic for money.
-   Use a balanced, auditable double-entry-inspired ledger for posted
    financial events.
-   Every posted journal must balance: total debits equal total credits.
-   Use atomic posting functions/database transactions; do not let
    clients write ledger rows directly.
-   Transfers between owned asset accounts are not income or expense.
-   Contributions into pooled shared accounts are not income for
    consolidated group performance reporting; classify them as
    funding/contribution flows.
-   UPI/debit-card payment does not create a second account balance.
    Record the underlying bank account as the money account and the
    card/UPI instrument as payment metadata.
-   Credit-card purchases increase the card liability and record the
    expense. Paying the card bill reduces bank cash and card liability;
    do not count the payment as a second expense.
-   Loan principal repayment reduces liability; interest/fees are
    expenses.
-   Investment purchases move value from cash/bank to investment assets;
    they are not consumption expenses. Track fees separately as expenses
    where applicable.
-   Refunds should link to the original transaction where possible and
    reverse/reduce the appropriate amount.
-   Opening balances must be represented explicitly and be auditable.
-   Never silently hard-delete posted financial history. Use
    reversal/correction entries and audit records.
-   Define rounding and split remainder allocation deterministically in
    `docs/FINANCIAL_RULES.md`.

## 5. Workspace and access rules

-   Personal workspace: exactly one owner; private by default.
-   Duo workspace: exactly two active members.
-   Group workspace: two or more active members (product may permit
    creation with one owner before inviting others).
-   Owner has full control, including ownership transfer and workspace
    closure.
-   Admin manages members/settings and permitted financial operations
    but cannot access any member's Personal workspace.
-   Member can view and perform allowed operations according to
    workspace policy.
-   Validate membership and role on every server-side operation.
-   Invitation tokens must be cryptographically random, stored hashed
    where practical, single-use, revocable, expiring, and accepted only
    after authentication.
-   Removing a member revokes future access. Preserve historical
    attribution and financial records.
-   Never trust a user ID, workspace ID, role, account ID, or amount
    supplied by the browser without authorization and validation.

## 6. Security and privacy

-   Enable RLS on every table exposed through Supabase APIs.
-   Prefer private schemas/tables and narrowly scoped RPCs for ledger
    posting.
-   Never expose Supabase service-role keys in client bundles.
-   Use server-only environment variables for privileged operations.
-   Check authorization inside database functions as well as server code
    for sensitive writes.
-   Scope realtime subscriptions by authorized workspace membership; do
    not broadcast private account data globally.
-   Restrict receipt/file access using private buckets and short-lived
    signed URLs after authorization.
-   Rate-limit authentication, invitation, import, and sensitive write
    endpoints.
-   Avoid logging full transaction descriptions, account identifiers,
    tokens, or sensitive financial payloads.
-   Add audit events for membership changes, role changes, imports,
    posted/reversed transactions, and account changes.
-   Implement account export and deletion workflows with clear
    retention/legal considerations documented.

## 7. Technical conventions

-   Next.js App Router + TypeScript.
-   Tailwind CSS + shadcn/ui + Lucide.
-   Supabase PostgreSQL, Supabase Auth, Supabase Realtime, and Supabase
    Storage.
-   Supabase typed client and SQL migrations; do not add Prisma unless a
    documented decision is approved.
-   Zod for input validation; React Hook Form for complex forms.
-   Recharts for charts; Papa Parse or equivalent for CSV parsing.
-   Vitest for unit/integration tests; Playwright for end-to-end tests.
-   Use server components by default; client components only where
    interaction/state requires them.
-   Keep domain/business logic outside React components.
-   Use accessible labels, keyboard navigation, contrast, and responsive
    layouts.
-   Use Asia/Kolkata as the initial default timezone; store timestamps
    in UTC and display in the user's configured timezone.
-   Financial year defaults to April--March; allow future
    configurability without changing historical transaction dates.

## 8. Required development workflow

Before each task: 1. Read this file and relevant module documentation.
2. Inspect current code and tests. 3. State the intended files/modules
to change. 4. Identify security and financial implications. 5. Implement
the smallest cohesive change. 6. Add/update tests. 7. Run relevant lint,
typecheck, tests, and build where feasible. 8. Update documentation and
`TASKS.md`. 9. Report exact commands and outcomes, including failures.

Do not silently change public APIs, database schema, accounting
semantics, or workspace permissions. Propose an ADR in `docs/decisions/`
for material architecture changes and wait for approval.

## 9. Scope control

-   Do not implement AI features.
-   Do not integrate directly with banks, UPI networks, brokerages, or
    payment gateways in the initial scope.
-   Do not store bank credentials, card numbers, CVVs, UPI PINs, or
    banking passwords.
-   Do not claim to execute payments or move real money.
-   CSV import is file-based data ingestion only.
-   Do not implement bills/subscriptions until the core MVP is accepted.
-   Do not build native mobile apps; deliver a responsive web
    app/PWA-ready architecture.

## 10. Definition of done

A feature is done only when: - Requirements and edge cases are
documented. - Server-side authorization and RLS are implemented where
relevant. - Validation and useful error states exist. - Financial
operations are atomic and auditable. - Unit/integration/E2E tests
appropriate to risk pass. - Typecheck, lint, and production build pass
(or failures are explicitly reported). - UI is responsive and
accessible. - No secrets or test financial data leak into production
configuration. - Documentation and task status are updated.
