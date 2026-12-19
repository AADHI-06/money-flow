# Security review (Phase 10)

The checklist from ADR 0010 §4, on the one database that serves the live
site (ADR 0011: there is no staging). Each item says what was checked, how,
and the result.

Last updated: 2026-12-19.

## 1. RLS and grants

| Check | How | Result |
|---|---|---|
| RLS on every public and private table | `npm run db:inspect` | Pass, no problems (2026-12-19) |
| API roles have only the intended grants and function EXECUTE rights | same (allowlist in `scripts/inspect-db-security.mjs`) | Pass |
| Every SECURITY DEFINER function has a fixed `search_path` | same | Pass |
| Users A/B/C matrix (`docs/SECURITY.md` §9) and per-phase DB tests | `npm run test:db`; `npm run test:db:remote` | Pass on PGlite and on the hosted database (2026-12-09) |
| Supabase security advisor | Dashboard → Advisors | Reviewed 2026-12-19, nothing to fix (below) |

Supabase's security advisor reports, all expected:

- 62 SECURITY DEFINER functions callable by signed-in users: these are the
  app's RPCs. Each checks membership and role itself, and the inspection
  allowlist above names exactly these.
- RLS on with no policies on `private.rate_limit_buckets` and
  `private.workspace_purges`: no API access at all, as intended.
- Leaked-password protection off: a paid-plan feature; the app enforces a
  10-character minimum with letters and digits instead.

New in Phase 10: `public.delete_my_account` (authenticated only) and
`private.purge_allowed` (a yes/no for the current transaction, callable by
API roles because trigger WHEN conditions run as the caller). Marking a
workspace for purge is possible only inside `private.purge_personal_workspace`,
which no API role can execute; DB tests check both refusals and that a
stale marker from another transaction grants nothing.

## 2. Service role and secrets

Every use of the service-role client (`createAdminClient`), each after the
caller has been verified:

| Where | Why it can't run as the user |
|---|---|
| `src/modules/auth/rate-limit.ts` | Rate-limit buckets live in `private`; anonymous callers (sign-in) must be limited too. Keys are SHA-256 hashes. |
| `src/modules/imports/export.ts` (`auditExport`) | `audit_logs` has no client write grant. Runs after membership (or, for the personal export, sign-in) is verified. |
| `src/modules/account/actions.ts` | Deleting the auth user needs the Admin API. Runs only after `delete_my_account` succeeded for the same signed-in user. |
| `src/app/api/health/route.ts` | Public, so no user to run as; `anon` has no table grants. Reads one system category ID (no user data) and returns only up/down. |

- Client code cannot import `@/lib/supabase/admin` or `@/config/env.server`:
  an ESLint rule for `src/components` and `src/hooks`, plus `server-only`,
  which fails the build.
- Secrets in the client bundle: after `npm run build`, search `.next/static`
  for `SUPABASE_SERVICE_ROLE_KEY`'s value and `SUPABASE_DB_URL`. Run on
  each environment's build (CI uses placeholders, so its build can't leak
  real values). **Open: check the first Vercel build.**
- Secret scanning: gitleaks runs in CI on every push.

## 3. Headers

Set in `next.config.ts` from `src/config/security-headers.ts`, with unit
tests and an E2E check:

- **Content-Security-Policy** (Q6 (a)): `default-src 'self'`; scripts
  `'self' 'unsafe-inline'` (no eval in production); `connect-src` limited
  to the environment's Supabase origin over HTTPS and WSS;
  `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`;
  `frame-ancestors 'none'`; `upgrade-insecure-requests` on HTTPS.
  `'unsafe-inline'` is acceptable because React escapes output and the
  `react/no-danger` lint rule forbids raw HTML.
- On the first deployment, check the browser console on every page for
  CSP reports. `CSP_REPORT_ONLY=1` in Vercel switches to report-only if
  something is blocked. **Open.**
- HSTS two years with subdomains; `X-Frame-Options: DENY`; `nosniff`;
  strict-origin-when-cross-origin referrer; camera, microphone,
  geolocation and payment disabled.
- Verified on dev: the full signed-in E2E suite passes with the policy
  enforced (realtime, charts and theme switching work).

## 4. Input surfaces

Every server action validates its input with Zod and re-checks the user
(`requireUser`) and, for workspace actions, membership and role. The
database repeats the authorization inside each RPC. Rate limits:

| Surface | Limit |
|---|---|
| Sign-in | 30 per IP and 10 per email per 15 min |
| Sign-up | 5 per IP per hour |
| Password reset | 5 per IP and 3 per email per hour |
| Password update | 5 per user per 15 min |
| Create space | 10 per user per hour |
| Invitations | create 30 per user per hour; respond 20 per user and 60 per IP per 15 min |
| CSV import | 20 per user per hour |
| CSV exports (transactions, analytics) | 60 per user per hour (new) |
| Download my data | 5 per user per hour (new) |
| Delete account | 5 per user per hour (new) |

Route handlers: `/api/health` (public, status only),
`/api/account/export.zip` and the two workspace CSV exports (signed in,
membership checked, rate-limited, audited), `/auth/confirm` (refuses open
redirects; covered by E2E).

## 5. Dependencies

- `npm audit --omit=dev --audit-level=high`: **0 vulnerabilities** in
  production dependencies; CI fails on any new high one.
- The remaining advisories are in development tools (the shadcn CLI and
  its `cross-spawn`), which never ship in the browser or server bundle.

## 6. Logging

- Server logs go through `logEvent` (`src/lib/log.ts`): only event name,
  `code`, `status`, `route`, `fn`, `durationMs`, `ok` and `count` are
  written; anything else is dropped, emails and long digit runs are masked.
  Unit-tested.
- Two raw calls remain, both safe: the client error boundary logs only the
  error digest, and the proxy logs which environment variable is missing
  (never its value).

## 7. Accessibility (ADR 0010 §8)

- Automated: axe-core WCAG 2.2 AA rules on every signed-out page (CI) and
  every signed-in page in light and dark (dev). Fixed: names of the account
  menu and workspace switcher (2.5.3), destructive button contrast,
  focusable chart SVG inside `aria-hidden`.
- Manual keyboard and screen-reader pass: **open** (on the live site).

## Open before go-live

- The bundle secret search and CSP console check on the first Vercel build.
- Error tracking: replaced by Vercel logs and the keep-alive failure email
  (ADR 0011).
- Performance with a large data set: not run; at a few users the database
  stays small (17 MB of 500 MB).
