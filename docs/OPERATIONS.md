# Operations runbook

How Money Flow runs on free hosting (ADR 0011). Nothing here contains
secrets: keys live in `.env.local` (never committed) and in Vercel's
environment settings.

## The setup

| Part | Service | Notes |
|---|---|---|
| App | Vercel Hobby (free) | Deploys from `main`; default `*.vercel.app` address; Functions in Tokyo (`hnd1`, `vercel.json`) |
| Database, sign-in, realtime | Supabase Free | The one project, Tokyo (`ap-northeast-1`); fingerprint `cd35bf00` in `scripts/db-project.json` |
| Auth email | Gmail SMTP | Confirmation and password reset; about 500 messages a day |
| Checks | GitHub Actions (free) | `CI` on every push; `Keep database awake` daily |

There is one environment. `npm run dev` on your PC uses the same database
as the live site, so treat local testing as real use.

### Free-tier limits that matter

| Limit | What happens | What to do |
|---|---|---|
| Supabase pauses after a week of little database use | The site shows errors until the project is resumed | The daily keep-alive job prevents it. If paused: Supabase dashboard → project → **Resume** (within 90 days; data is kept) |
| No automatic database backups | Data lost with the project is gone | `npm run db:backup` before each migration and at least weekly |
| Supabase database 500 MB, egress 5 GB a month | Service restrictions after a grace period | Currently 17 MB; check the dashboard's Usage page monthly |
| Supabase built-in email only reaches your Supabase team | Others never get confirmation or reset email | Gmail SMTP (below) |
| Vercel Hobby: 1M function calls, 4 CPU-hours, 100 GB transfer a month | Over the limit, the feature stops until the 30-day window resets; never billed | Far above a few users' needs |
| Vercel Hobby keeps 1 hour of runtime logs | Older errors aren't visible | Look soon after a problem |
| Two active free Supabase projects per organisation | A third can't start | Pause an unused project first |

## First deployment

1. **Vercel.** Sign in with GitHub, **Add New → Project**, import the
   repository, keep the detected Next.js settings. Under **Environment
   Variables** add, for Production and Preview:

   | Name | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the `anon` public key from the same page |
   | `SUPABASE_SERVICE_ROLE_KEY` | the `service_role` key (secret: Vercel only, never in the browser) |
   | `NEXT_PUBLIC_APP_URL` | `https://<your-project>.vercel.app` (fill in after the first deploy shows the address, then redeploy) |

   Do not add `SUPABASE_DB_URL` to Vercel; only local scripts use it.
2. **Supabase → Authentication → URL Configuration.** Site URL: the
   Vercel address. Redirect URLs: `https://<your-project>.vercel.app/**`
   and `http://localhost:3000/**`. Also check, under Authentication: the
   **Confirm signup** and **Reset password** email templates are
   `supabase/templates/confirmation.html` and `recovery.html`, and the
   password policy is at least 10 characters with letters and digits.
3. **Gmail SMTP.** In your Google Account turn on 2-Step Verification,
   then create an app password (Security → App passwords). In Supabase →
   Authentication → Emails → SMTP Settings, enable custom SMTP:
   host `smtp.gmail.com`, port `465`, username your Gmail address, password
   the 16-character app password, sender name `Money Flow`, sender email
   your Gmail address. Then Authentication → Rate Limits: emails per hour
   `30` is plenty. Keep **Confirm email** on (Authentication → Sign In /
   Providers → Email).
4. **Keep-alive.** GitHub repository → Settings → Secrets and variables →
   Actions → **Variables** → New repository variable `APP_URL` = the
   Vercel address. Then Actions → **Keep database awake** → Run workflow,
   and check it passes.
5. **Smoke test** on the live address: sign up (the confirmation email
   arrives from your Gmail), sign in, add a bank account and an expense,
   create a Duo and copy its invitation link, open `/api/health`, and on
   iPhone Safari use Share → **Add to Home Screen**.

## Migrations

Every migration first passes the PGlite DB tests in CI (`npm test`). Then,
with approval:

```bash
npm run db:backup                 # always first
npm run db:push -- --dry-run      # shows exactly what would apply
npm run db:push -- --yes
npm run db:types                  # regenerate src/types/database.ts
npm run db:inspect                # RLS, grants and functions audit
npm run test:db:remote            # rolls everything back; slow over the network
```

Migrations are forward-only: fix a mistake with a new migration.

## Backups

```bash
npm run db:backup
```

Saves `backups/money-flow-<date>.backup` (git-ignored): every app table,
the 28 system categories, and the auth users with their password hashes,
taken in one consistent snapshot. It needs no Docker or `pg_dump`: the
schema itself is rebuilt from `supabase/migrations`, so the backup holds
data only.

The file contains everyone's financial data, emails and password hashes.
Copy it somewhere private off this PC (for example your own cloud drive),
and delete old copies you no longer need. Accounts deleted in the app stay
in older backup files until those are deleted.

Back up before every migration, and at least once a week.

### Restoring

A restore always goes into a database that has its migrations but no users
or workspaces yet, normally a new free Supabase project:

1. Create the new project (pause another if you already have two active).
2. Keep a copy of the current `.env.local`, then set its
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_DB_URL` to the new project's.
3. `npm run db:push -- --dry-run` stops and prints the new project's
   fingerprint. After checking in the dashboard that it is the new project,
   put it in `scripts/db-project.json`.
4. `npm run db:push -- --yes` creates the schema.
5. `npm run db:restore -- backups/<file>.backup --yes` loads the data in
   one transaction. It refuses a database that already has users or
   workspaces, and checks that the row counts match and every journal
   balances; if anything fails, nothing is changed.
6. `npm run db:inspect`.
7. Repeat steps 1–4 of **First deployment** for the new project (Vercel
   variables, URL configuration, SMTP), and redeploy.

People keep their passwords but must sign in again.

### Restore drill

Run one after setting up, then every few months. Do steps 1–6 into a
scratch project, open the app against it locally, check a few balances,
then delete the scratch project and put `.env.local` and
`scripts/db-project.json` back.

| Date | Backup | Result |
|---|---|---|
| 2026-12-19 | Test data (1,934 rows, 25 tables), restored in place into the emptied hosted project | Counts matched, every journal balanced, and a fresh backup was byte-identical. Not yet run into a new project |

## Monitoring

- **Health:** `GET /api/health` runs one small database query and returns
  `{"status":"ok"}` (200) or `"degraded"` (503). It reveals nothing else.
- **Alerts:** the daily **Keep database awake** run fails when the app or
  the database is down, and GitHub emails the repository owner.
- **Logs:** Vercel → project → Logs. Lines are JSON from `logEvent`,
  carrying error codes only, never user content.
- **Usage:** Supabase → Organization → Usage, and Vercel → Usage, monthly.

## Rollback

- **App:** Vercel → Deployments → the previous good deployment →
  **Promote to Production**. Takes about a minute.
- **Database:** fix forward with a new migration. Restore from a backup
  only after data loss, into a new project as above.
