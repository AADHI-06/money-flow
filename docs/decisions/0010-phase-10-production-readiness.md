# 0010: Phase 10 production readiness

- **Status:** Accepted (2026-12-09, with Q1–Q8 answered as recommended)
- **Partly replaced by:** [ADR 0011](0011-free-tier-single-environment.md) (2026-12-19).
  Staging, the Pro plan, Resend, Sentry, the paid uptime monitor and the
  Mumbai region no longer apply; the security, export, deletion and
  accessibility work stands.
- **Date:** 2026-12-09
- **Area:** deployment, security, operations, privacy

## Context

Phases 0–8 are accepted. Phase 10 (`docs/DEVELOPMENT_ROADMAP.md`) covers:

- a security review
- a performance and accessibility review
- a backup and restore drill
- observability
- staging acceptance and production deployment

Phase 9 (bills and subscriptions) waits for MVP approval, so production
readiness comes first.

The binding requirements are:

- **Environments** (`docs/ARCHITECTURE.md` §8): local, staging and
  production, each with its own Supabase project. Secrets live in the
  deployment environment, and destructive migrations never run against
  production from a local default command.
- **Non-functional** (`docs/PRD.md` §7): good performance on mobile
  networks, an accessible UI, backups with a restore procedure, and
  observability that never logs sensitive financial details.
- **Privacy** (`docs/SECURITY.md` §8 and `CLAUDE.md` §6): secure data
  export and account deletion workflows, with backup retention and
  deletion behaviour documented.
- **Your standing constraints:** verify the target project before any
  database change, apply no migration without your approval, never reset
  or drop data without explicit approval, and never print secrets.

Where things stand:

- **Environments:** only the development Supabase project (Tokyo,
  `ap-northeast-1`) exists. There is no staging, no production, and no
  hosting setup.
- **Security headers:** `nosniff`, `X-Frame-Options: DENY`, a referrer
  policy and a permissions policy are set. A Content-Security-Policy was
  explicitly deferred to this phase (`next.config.ts`).
- **CI:** the code is on GitHub but has no CI. Quality gates
  (`npm run check`, build, E2E) are run by hand.
- **Logging:** errors are logged with `console.error` and a database error
  code only, never payloads (34 call sites).
- **Service role:** used server-side in three places only: rate limiting,
  the export audit, and `admin.ts`.
- **Not built yet:**
  - data export and account deletion (Settings says they "arrive in a
    later phase")
  - receipt attachments
  - a health check, error tracking and uptime monitoring
- **Email:** auth emails use Supabase's built-in email service. It is
  rate-limited and meant for development only.
- **Open follow-ups:**
  - two-person E2E tests for Phases 4 and 5
  - npm audit warnings (shadcn, cross-spawn; development tools only)
  - two open test Duos on dev
- **Uncommitted work:** your installable-app (PWA) changes are in the
  working tree. This ADR doesn't depend on them, but the CSP below allows
  the web manifest and icons.

## Decision

Phase 10 is done in the order below. Nothing reaches production until
staging acceptance passes and you approve the go-live.

### 1. Environments and hosting (_Q1, Q2_)

- **Projects:** two new Supabase projects, `money-flow-staging` and
  `money-flow-prod`, in the region chosen under Q1. Production is on the
  plan chosen under Q2.
- **Hosting:** the app is hosted on Vercel (as `docs/ARCHITECTURE.md` already
  says), with server functions in the same region as the
  database:
  - production deploys from `main`
  - staging deploys from a `staging` branch
  - pull requests get preview deployments that use the staging project,
    never production
- **Secrets:** each environment's keys are set in Vercel's settings for
  that environment only. The service-role key is a server-only variable
  there. Locally, separate env files (`.env.staging.local`,
  `.env.production.local`) are git-ignored, and scripts refuse to run
  without an explicit target.
- **Supabase Auth settings** for staging and production:
  - email confirmation on
  - leaked-password protection on
  - minimum password length matching the app
  - site URL and redirect URLs restricted to the environment's own domain
  - custom email sending (_Q4_)

### 2. Migrations to staging and production (_Q3_)

- `scripts/supabase-db.mjs` gains a required `--target dev|staging|prod`
  flag. Before doing anything, it:
  - prints the target's project-ref fingerprint (never the ref or the
    connection string)
  - checks the fingerprint against the one expected for that target
  - for `prod`, makes you type the target name to confirm
- **Order:** migrations go to staging first. They go to production only
  after staging acceptance, and only with your approval each time, as now.
- **Before every production migration:** a dry run, the dry-run list shown
  to you, and a fresh backup (§5).
- **No destructive SQL:** `db reset`, seeding and similar commands refuse
  the `prod` target outright.

### 3. Continuous integration

GitHub Actions runs on every push and pull request:

- format check, lint and typecheck
- unit and local database (PGlite) tests
- the production build
- a secret scan of the diff (gitleaks)
- `npm audit --omit=dev` at high severity

The jobs use no project secrets. The staging E2E suite and the remote
database tests run on demand from the workflow, using staging secrets
stored as a protected GitHub environment. Branch protection on `main`
requires CI to pass.

### 4. Security review

Done as a written checklist in `docs/SECURITY_REVIEW.md`, and repeated
before go-live:

- **RLS and grants:**
  - `npm run db:inspect` and the remote database tests against staging,
    including the users A/B/C matrix in `docs/SECURITY.md` §9
  - Supabase's security and performance advisors on staging, with any
    findings fixed or explained
- **Service-role and secrets audit:**
  - every use of `createAdminClient` is listed and justified
  - nothing server-only is imported by a client component (an ESLint rule
    and a build check)
  - nothing secret is in the client bundle (grep of the build output)
- **Content-Security-Policy** (_Q6_): `default-src 'self'`,
  `connect-src` limited to the environment's Supabase URL (HTTPS and
  WSS), `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`,
  `frame-ancestors 'none'`, and `upgrade-insecure-requests`. It is
  deployed report-only on staging first, then enforced.
- **Other headers:** HSTS (two years, include subdomains) on production
  domains.
- **Input surfaces:** every server action and route is re-listed with its
  Zod schema, authorization check and rate limit (sign-in, recovery,
  invitations and imports already have limits; exports get one).
- **Dependencies:** the existing audit warnings are triaged. Development
  tools are allowed only if they never ship to the browser or server
  bundle.
- **Logging:** the 34 log call sites are checked so that none prints
  descriptions, amounts, account names, emails or tokens.

### 5. Backups and the restore drill (_Q2_)

- **Production backups:** the managed daily backups of the plan chosen
  under Q2.
- **Before each production migration:** an extra logical dump (schema and
  data, `supabase db dump`). It's encrypted at rest and kept in storage
  you control, with the location in the runbook, not the repository.
- **The drill:**
  1. Restore the latest staging dump into a fresh scratch project.
  2. Run `db:inspect`.
  3. Run reconciliation queries: every journal balances, account balances
     equal the sum of ledger lines, and the analytics totals equal the
     ledger.
  4. Record the time taken.
  5. Delete the scratch project, with your approval.

  The drill is repeated on a production backup before go-live, restoring
  only into a scratch project, never over production.

- **Retention:** documented in `docs/OPERATIONS.md`, including how long
  deleted accounts persist in backups (§7).

### 6. Observability (_Q5_)

- **Health check:** `GET /api/health` reports whether the app is up and the
  database answers a trivial query. It returns no data and no version
  details.
- **Structured logs:** each server log line has an event name, the route,
  a request id and a database error code. It never includes user content,
  amounts or emails. A small `logEvent` helper replaces the raw
  `console.error` calls.
- **Error tracking** as chosen under Q5, with request bodies, cookies,
  headers and query strings stripped before sending.
- **Uptime:** a monitor checks the health route. Alerts go to your email.

### 7. Data export and account deletion (_Q7_)

- **Export:** Settings gains "Download my data". It produces a ZIP of CSV
  files covering:
  - your profile
  - your Personal workspace's accounts, transactions (the Phase 7 export),
    budgets, goals, holdings and valuations
  - your memberships, and your own contributions, splits and settlements in
    shared spaces

  The export is rate-limited and recorded in the audit log.

- **Deletion:** Settings gains "Delete my account", with a second step
  where you type your email. It works like this:
  - **Shared spaces first:** deletion is refused while you are the owner of
    a shared space with other members. You transfer ownership or close the
    space first, as `leave_workspace` already requires.
  - **Leaving:** you leave every shared space. The financial records there
    stay, because the other members' ledger depends on them, and your name
    on them becomes "Former member" (already used for removed members).
  - **Personal data:** your Personal workspace and everything in it is
    deleted by one audited database function. It's the only path allowed to
    remove posted journals, and only for a Personal workspace whose owner is
    being deleted.
  - **Your profile and sign-in:** deleted last, through the service role on
    the server.
  - **Backups:** the deleted data stays in backups until they expire, as
    documented under §5.
- Both features get DB, unit and E2E tests, including a check that deleting
  one user's account leaves every shared space's ledger balanced and
  unchanged.

### 8. Performance and accessibility

- **Performance:**
  - Seed staging with a synthetic workspace of 20,000 journals.
  - Check query plans for analytics, account balances and the transactions
    list, and add indexes where a plan scans the whole table.
  - Targets on a throttled mobile profile:
    - analytics for a year at p95 under 1.5 s on the server
    - dashboards at p95 under 1 s
    - Largest Contentful Paint under 2.5 s on the main pages
- **Accessibility:**
  - an axe-core check in Playwright on every main page, in light and dark
    themes and desktop and mobile layouts (no serious or critical issues)
  - a manual keyboard-only pass and a screen reader pass (NVDA) over the
    main flows
  - the target is WCAG 2.2 AA
  - findings are fixed or listed with a reason

### 9. Staging acceptance and go-live (_Q8_)

- **Staging acceptance** is the PRD §8 MVP checklist run on staging:
  - the full E2E suite, including two-person tests with a second staging
    test user (closing the Phase 4 and 5 follow-ups: invitation,
    realtime update, split and settle-up)
  - the remote database tests
  - the restore drill
  - the security, performance and accessibility checklists
- **Go-live** follows a written runbook (`docs/OPERATIONS.md`):
  1. backup
  2. dry run
  3. your approval
  4. migrations
  5. deploy
  6. health check
  7. a smoke test with your own account
- Rollback means redeploying the previous Vercel build. Migrations are
  additive. A broken migration is fixed by a new forward migration,
  restored from the pre-migration dump only with your approval.
- No test data or test users ever go into production.

### Not in this phase

- receipt attachments (a PRD feature, not an MVP acceptance item; it needs
  its own Storage design)
- bills and subscriptions (Phase 9)
- multi-factor authentication
- native apps

## Resolved questions

Approved on 2026-12-09: **Q1 (a)** to **Q8 (a)**, all as recommended. The
options as proposed are kept below for the record.

### Options as proposed

- **Q1. Region for staging and production.**
  - **Option (a), Mumbai (`ap-south-1`), with Vercel functions in
    `bom1` (recommended).** Closest to Indian users, and keeps financial
    data in India.
  - **Option (b), the same region as dev (Tokyo).** Matches dev, but adds
    latency for Indian users.
- **Q2. Supabase plan and backups for production.**
  - **Option (a), Pro with daily backups (7-day retention), plus an
    encrypted logical dump before each migration (recommended).**
    Restoring from a daily backup can lose up to a day of entries.
  - **Option (b), Pro plus the point-in-time recovery add-on.** Restores
    to any second, but costs noticeably more.
  - **Option (c), the free plan.** It has no managed backups, so I don't
    recommend it for real financial data. Staging can use the free plan in
    any case.
- **Q3. Who applies production migrations.**
  - **Option (a), the guarded script, run here only after your approval
    each time (recommended).** Same as today, plus the target check and
    typed confirmation.
  - **Option (b), a GitHub Actions deploy job with you as the required
    reviewer.** More automated, but production database credentials then
    live in GitHub.
- **Q4. Email sending for sign-up, recovery and invitations.**
  - **Option (a), Resend over SMTP (recommended).** Simple setup and a
    free tier that covers this scale.
  - **Option (b), Amazon SES.** Cheaper at volume, more setup.
  - **Option (c), a provider or domain you already use.**
- **Q5. Error tracking.**
  - **Option (a), Sentry (free tier) with the scrubbing rules in §6
    (recommended).** Grouped errors and alerts.
  - **Option (b), Vercel's logs only.** No third party sees anything, but
    nothing groups errors or alerts on them.
- **Q6. Content-Security-Policy for scripts.**
  - **Option (a), a fixed policy with `script-src 'self'
'unsafe-inline'` (recommended).** It works with Next.js's prerendered
    page shells. React escapes output, and the code has no
    `dangerouslySetInnerHTML`; a lint rule will keep it that way.
  - **Option (b), a strict nonce-based policy set in the proxy.**
    Stronger against injected scripts, but every page must then be
    rendered per request, which gives up the prerendered shells and slows
    first loads.
- **Q7. Data export and account deletion.**
  - **Option (a), build both in this phase, before go-live
    (recommended).** `docs/SECURITY.md` §8 and `CLAUDE.md` §6 require them.
  - **Option (b), build export now; delete accounts on request by email,
    following a written procedure.**
- **Q8. Two-person tests.**
  - **Option (a), add a second staging test user and automate the
    invitation, realtime, split and settle-up flows (recommended).** This
    closes the Phase 4 and 5 follow-ups.
  - **Option (b), a manual two-browser walkthrough recorded in the
    acceptance notes.**

## Alternatives considered

- **Deploying straight to production without staging.** Rejected:
  `docs/ARCHITECTURE.md` §8 requires a separate staging project, and the
  restore drill and E2E need somewhere safe to run.
- **Self-hosting the app or database.** Rejected: more operational work
  for one person, and the architecture names Vercel and Supabase.
- **Running production migrations automatically on merge.** Rejected:
  your standing rule is approval before every migration.
- **Hard-deleting a departing user's shared-space records.** Rejected: it
  would unbalance the other members' ledger and break the reversal-only
  rule. Their attribution is anonymised instead.

## Consequences

**Positive:**

- A repeatable path from code to production, with every quality gate
  automated and production changes still approved by you.
- A tested restore, and a documented answer to "what happens to my data"
  when an account is deleted.
- Problems in production show up quickly, without logging financial
  details.

**Negative:**

- Running costs:
  - Supabase Pro for production, plus PITR if chosen
  - possibly a paid Vercel plan, which commercial use requires
  - email and error tracking are free at this scale
- More to maintain: three environments, CI, a runbook and periodic
  restore drills.
- Account deletion adds the only path that removes posted journals. It is
  narrowly limited to a deleted owner's Personal workspace and is audited.
- Phase 10 needs one migration (account deletion and data export
  functions, plus any indexes the performance review finds). It's applied
  to dev, then staging, then production, each step with your approval.

## Implementation notes

Built on 2026-12-09:

- **§2:** `scripts/db-target.mjs` (with unit tests). Fingerprints are the
  first 8 hex digits of SHA-256 of the project ref.
- **§3:** `.github/workflows/ci.yml` (no secrets) and
  `staging-checks.yml` (manual, `staging` environment secrets).
- **§4:** `src/config/security-headers.ts`; `CSP_REPORT_ONLY=1` switches to
  report-only. `upgrade-insecure-requests` is sent only when the app URL is
  HTTPS, so local and E2E builds over HTTP still work. Review record:
  `docs/SECURITY_REVIEW.md`.
- **§6:** `/api/health` checks Supabase Auth's health endpoint (no
  database query, no version). `logEvent` writes only allowlisted fields.
  Sentry waits for the production project.
- **§7:** migration `20261209150000_account_deletion`. Beyond the ADR text:
  - the foreign keys from `workspaces.owner_id` and
    `workspace_members.user_id` to `auth.users` are dropped, because they
    would block deleting the auth user; ids remain as attribution;
  - a shared space the user owns **alone** is closed (not refused), since no
    one else is affected; its owner membership stays, as every workspace
    keeps exactly one owner;
  - purging works through a transaction-scoped marker that the append-only
    guard triggers check in their WHEN clause.
    The export is a ZIP built by a small dependency-free writer
    (`src/lib/zip.ts`).
- **§8:** axe-core checks in `tests/e2e/a11y*.spec.ts`. The performance seed
  runs on staging.
- Also added at the user's request: installing to the iPhone home screen.
