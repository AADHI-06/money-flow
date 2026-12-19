# ADR 0011: Free-tier hosting on one environment

- Status: Accepted (2026-12-19)
- Replaces: the environment, backup, email, monitoring and region parts of
  [ADR 0010](0010-phase-10-production-readiness.md)

## Context

The hosting budget is ₹0 a month, and the priority is to get Money Flow
online and usable quickly. ADR 0010 planned separate staging and production
Supabase projects on the Pro plan, Resend for email, Sentry and an uptime
service. None of those fit the budget, and at the app's scale (a handful of
people) they add more to maintain than they protect.

The app itself already fits the free tiers: the database is 17 MB of the
500 MB allowed, nothing uses Storage, invitations are shared as links rather
than emailed, and no background jobs or outside services are wired into the
code.

## Decision

1. **Hosting.** Vercel Hobby, Supabase Free and GitHub Free only. Use the
   default `*.vercel.app` address. No paid plans or add-ons.
2. **One environment.** The existing Supabase project (Tokyo,
   `ap-northeast-1`) becomes the live database. There is no staging project.
   Every database script reads `.env.local` and still checks the project
   fingerprint recorded in `scripts/db-project.json`; the `--target` and
   `--confirm prod` flags are gone. Before going live, the test data is
   backed up and removed; the schema and the 28 system categories stay.
3. **Region.** Vercel Functions run in Tokyo (`hnd1`, set in `vercel.json`),
   next to the database. Hobby allows exactly one region.
4. **Email.** Supabase Auth sends confirmation and password-reset email
   through Gmail SMTP with an app password (free, about 500 messages a day).
   Supabase's built-in sender only delivers to members of the Supabase
   organisation, so it cannot serve other users. Email confirmation stays
   on. Invitations keep working by copyable link, without email.
5. **Backups.** No automatic backups on the free plan, so `npm run db:backup`
   saves all app data and the auth users to a git-ignored `backups/` file,
   without Docker or `pg_dump`. The schema comes from `supabase/migrations`.
   `npm run db:restore` loads a backup into an empty project in one
   transaction and verifies row counts and that every journal balances.
   Back up before every migration and at least weekly.
6. **Pausing and monitoring.** A daily GitHub Actions job calls the public
   `/api/health`, which now runs one real database query (reading a system
   category, returning only up/down). That keeps the free project from
   pausing after a week of low activity, and a failed run emails the
   repository owner. No Sentry or paid uptime service: Vercel's runtime logs
   and the allowlist-only `logEvent` logging are enough at this scale.
7. **Tests.** CI is unchanged. The signed-in browser tests and remote DB
   tests run against the live database only when checking a release or a
   migration. Remote DB tests roll back everything; signed-in browser tests
   write only inside the E2E test account's own workspaces.

Unchanged: Next.js and Supabase, RLS on every table, server-side
authorization, the double-entry ledger and every financial rule, splits,
settlements, pooled accounts, personal finance, export and account deletion,
the security headers and rate limits.

## Consequences

- No place to try a migration before it reaches real data. Mitigations: every
  migration passes the PGlite DB tests first, a backup is taken right before
  it, and `db:push --dry-run` shows exactly what will apply.
- Password reset depends on a personal Gmail account. If it is ever
  disabled, sign-in still works; only confirmation and reset emails stop.
- The database stays in Tokyo, so pages are a little slower from India than
  they would be from Mumbai. Moving would mean a new project and a restore.
- Supabase's "leaked password protection" is a paid feature and stays off.
- A paused project (if the keep-alive stops) is restored from the dashboard
  within 90 days, with its data intact.
- Scheduled workflows in a public repository stop after 60 days without
  commits; GitHub emails before that happens, and one click re-enables them.
