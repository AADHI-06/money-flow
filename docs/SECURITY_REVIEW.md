# Security review (Phase 10)

The checklist from ADR 0010 §4. It is done once on dev (this record) and
**repeated on staging before go-live**. Each item says what was checked,
how, and the result. "Staging" items stay open until staging exists.

Last updated: 2026-12-09.

## 1. RLS and grants

| Check | How | Dev | Staging |
|---|---|---|---|
| RLS on every public and private table | `npm run db:inspect -- --target dev` | Pass, no problems | Open |
| API roles have only the intended grants and function EXECUTE rights | same (allowlist in `scripts/inspect-db-security.mjs`) | Pass | Open |
| Every SECURITY DEFINER function has a fixed `search_path` | same | Pass | Open |
| Users A/B/C matrix (`docs/SECURITY.md` §9) and per-phase DB tests | `npm run test:db`; `npm run test:db:remote -- --target dev` | 281 pass on PGlite | Open |
| Supabase security and performance advisors | Dashboard → Advisors | Not run | Open |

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

- Client code cannot import `@/lib/supabase/admin` or `@/config/env.server`:
  an ESLint rule for `src/components` and `src/hooks`, plus `server-only`,
  which fails the build.
- Secrets in the client bundle: after `npm run build`, search `.next/static`
  for `SUPABASE_SERVICE_ROLE_KEY`'s value and `SUPABASE_DB_URL`. Run on
  each environment's build (CI uses placeholders, so its build can't leak
  real values). **Open for staging and production builds.**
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
- On staging, deploy first with `CSP_REPORT_ONLY=1`, check the browser
  console on every page, then remove it. **Open.**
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
- Manual keyboard and screen-reader pass: **open** (staging).

## Open before go-live

- Every "Open" item above, on staging.
- Error tracking (Q5, Sentry) is configured with the production project.
- Performance targets with the 20,000-journal seed (ADR 0010 §8), on staging.
