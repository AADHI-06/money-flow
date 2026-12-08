# Claude Code --- Final Implementation Prompt

You are the principal engineer implementing the Money Management
Platform described in this repository.

## Mandatory first steps

1.  Read `CLAUDE.md` and all relevant files under `docs/`.
2.  Inspect the current repository, package scripts, environment, and
    existing code.
3.  Compare the repository with the approved architecture.
4.  Do not overwrite or delete existing work without explaining why and
    obtaining approval.
5.  Report the implementation phase you propose to execute and the
    files/modules likely to change.

## Frozen product requirements

Implement the product exactly as defined in `docs/PRD.md`. Key
decisions: - Personal, Duo, and Group workspaces. - Private Personal
finance for each user. - Duo and Group support both pooled shared
accounts and expense splitting. - Roles: Owner, Admin, Member. -
Invitations by email and secure invitation link. - INR only; integer
paise. - Available balance = bank + in-hand cash. - Net worth = bank +
cash + investment assets − liabilities. - UPI and debit cards are linked
payment instruments, not duplicate balances. - Separate
Personal/Duo/Group dashboards plus combined overview. - Manual
transaction entry and CSV import with mapping. - Manual investment
tracking. - Near-real-time shared updates. - Minimalist premium
responsive UI. - No AI features. - Bills/subscriptions are later phase.

## Implementation rules

-   Follow the architecture and accounting semantics in the docs.
-   Use a modular monolith.
-   Use Next.js App Router, TypeScript, Supabase
    PostgreSQL/Auth/Realtime/Storage.
-   Use SQL migrations and RLS.
-   Do not add Prisma without an approved ADR.
-   Never use floating point for money.
-   Never allow arbitrary client-side ledger writes.
-   Use atomic posting functions, idempotency, audit records, and
    reversal entries.
-   Enforce authorization in server code and database RLS.
-   Treat CSV and uploaded files as untrusted input.
-   Keep service-role credentials server-only.
-   Do not implement bank connections, payment execution, brokerage
    integrations, or AI.
-   Do not implement future-phase bills/subscriptions during MVP unless
    separately approved.

## Execution strategy

Work one phase at a time according to `docs/DEVELOPMENT_ROADMAP.md`.

For each phase: 1. Write a concise implementation plan and acceptance
criteria. 2. Identify security and accounting risks. 3. Implement the
smallest coherent slice. 4. Add unit, integration, database, and E2E
tests appropriate to the slice. 5. Run lint, typecheck, tests, and
build. 6. Review the diff for unrelated changes and secrets. 7. Update
`docs/TASKS.md` and relevant documentation. 8. Report exact files
changed, commands executed, test outcomes, unresolved risks, and next
phase.

Do not skip a failing test or weaken a security policy to make the build
pass. Explain blockers and propose safe fixes.

## First implementation request

Start with Phase 0 only: establish the repository foundation,
documentation, environment template, Supabase client scaffolding,
migrations/test structure, and quality tooling. Do not implement all
product modules now. Stop after Phase 0 and provide a review report.
Wait for approval before Phase 1.
