# Operations runbook

How Money Flow is run in staging and production (ADR 0010). Nothing here
contains secrets: keys live in each environment's `.env.*.local` file
(never committed) and in Vercel's environment settings.

## Environments

| | Dev | Staging | Production |
|---|---|---|---|
| Supabase project | existing (Tokyo) | new, Mumbai (`ap-south-1`) | new, Mumbai, Pro plan |
| Hosting | local `npm run dev` | Vercel preview/staging | Vercel production (`bom1`) |
| Local env file | `.env.local` | `.env.staging.local` | `.env.production.local` |
| Fingerprint in `scripts/db-targets.json` | `cd35bf00` | to record | to record |
| Data | synthetic only | synthetic only | real |

Pull request previews use staging, never production. Each Vercel
environment gets only its own project's keys.

**Recording a new project's fingerprint:** run
`node scripts/supabase-db.mjs push --target staging --dry-run`. It stops and
prints the fingerprint (8 hex digits of a hash of the project ref; not the
ref itself). Check in the Supabase dashboard that it's the intended
project, then put the fingerprint in `scripts/db-targets.json` and commit.

### Auth settings (staging and production)

- Site URL and redirect URLs: the environment's own domain only.
- Email confirmation on; custom SMTP through Resend (Q4) with the
  domain's SPF and DKIM records.
- Leaked-password protection on; minimum password length matches the app.

## Migrations

Order is always dev → staging → production, and each step needs explicit
approval.

```bash
node scripts/supabase-db.mjs push --target staging --dry-run
node scripts/supabase-db.mjs push --target staging --yes
node scripts/test-db-remote.mjs --target staging
node scripts/inspect-db-security.mjs --target staging
```

Production additionally needs `--confirm prod`, and a dump first:

```bash
node scripts/supabase-db.mjs dump --target prod --confirm prod -f <outside-repo>/prod-<date>.sql
node scripts/supabase-db.mjs push --target prod --confirm prod --dry-run
node scripts/supabase-db.mjs push --target prod --confirm prod --yes
node scripts/inspect-db-security.mjs --target prod --confirm prod
```

Remote tests and E2E refuse production by design.

## Backups and restore

- **Daily backups:** Supabase Pro, kept 7 days (Q2 (a)). A restore can lose
  up to a day of changes.
- **Before each production migration:** the dump above, stored encrypted
  outside the repository. Record its location here: _to be filled in at
  go-live_.
- **Deleted accounts:** removed from the live database at once; they remain
  in backups until those expire (up to 7 days) and in any pre-migration
  dump until it's deleted. Settings tells users this.

### Restore drill (before go-live, then quarterly)

1. Create a scratch Supabase project (never restore over a live one).
2. Restore the latest staging dump into it.
3. Point a temporary `scratch` env file at it and run `db:inspect`.
4. Run the reconciliation queries:
   ```sql
   -- every journal balances
   select journal_id from public.ledger_entries group by journal_id
   having sum(case when side = 'debit' then amount_paise else -amount_paise end) <> 0;
   -- every ledger line belongs to its journal's workspace and account
   select l.id from public.ledger_entries l
   join public.journal_entries j on j.id = l.journal_id
   left join public.accounts a on a.id = l.account_id
   where l.workspace_id <> j.workspace_id
      or (l.account_id is not null and a.workspace_id is distinct from l.workspace_id);
   ```
   Both must return no rows. Then compare, between the source and the
   restore, the per-workspace counts of journals and ledger lines and the
   sum of `account_balances.balance_paise` per workspace; they must match.
   (Balances are a view over the ledger, so they can't drift on their own;
   the comparison catches a partial restore.)
5. Record the date, the time taken and the result below.
6. Delete the scratch project, with approval.

| Date | Source | Time taken | Result |
|---|---|---|---|
| _not yet run_ | | | |

## Monitoring

- **Health:** `GET /api/health` returns `{"status":"ok"}` (200) or
  `"degraded"` (503) when Supabase doesn't answer within 3 seconds.
- **Uptime:** an external monitor polls the health route every 5 minutes
  and emails the owner on failure.
- **Logs:** Vercel function logs. Lines are JSON from `logEvent`, carrying
  error codes only, never user content.
- **Errors:** Sentry (Q5), with request bodies, cookies, headers and query
  strings stripped. _Configured at go-live._

## Go-live checklist

1. All CI checks green on `main`.
2. Staging: migrations applied, remote DB tests and full E2E pass
   (`Staging checks` workflow), restore drill done, security review open
   items closed, CSP enforced, manual accessibility pass done, PRD MVP
   checklist walked through.
3. Production project created and fingerprint recorded; auth settings as
   above; SMTP verified.
4. Pre-migration dump, then migrations to production with approval.
5. Vercel production environment variables set; deploy.
6. Smoke test: health route, sign-up, sign-in, record a transaction,
   download my data. Then delete the smoke-test account.
7. Uptime monitor and error tracking receiving events.

## Rollback

- **App:** redeploy the previous Vercel deployment ("Promote to
  Production"). Takes effect in about a minute.
- **Database:** migrations are forward-only. Fix forward with a new
  migration; restore from backup only for data loss, after approval, and
  never over production without a fresh dump first.
