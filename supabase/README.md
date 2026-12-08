# Supabase

PostgreSQL schema, RLS policies, auth configuration, and database tests.

| Path          | Purpose                                                          |
| ------------- | ---------------------------------------------------------------- |
| `migrations/` | Ordered SQL migrations: the single source of truth for schema    |
| `tests/`      | Security tests (PGlite locally; real DB via `test:db:remote`)    |
| `templates/`  | Auth email templates (token-hash links to `/auth/confirm`)       |
| `config.toml` | Local stack configuration (auth policy mirrors the hosted setup) |
| `seed.sql`    | Synthetic local development seed data only (currently empty)     |

## Implemented model (Phase 1: identity)

| Object                               | Notes                                                                                                                                                                                        |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `profiles`                           | One row per auth user. Readable and updatable only by that user. Updates are limited to `display_name`, `timezone` and `preferences`. The timezone is validated against `pg_timezone_names`. |
| `workspaces`                         | Types are `personal`, `duo` and `group`; currency is `INR` only. Each user has exactly one Personal workspace. The type can't change, and Personal ownership can't be transferred.           |
| `workspace_members`                  | Roles are `owner`, `admin` and `member`; status is `active` or `removed`. Removal is a status change, never a delete.                                                                        |
| `audit_logs`                         | Append-only: update, delete and truncate are blocked even for privileged roles. Owners and admins can read their workspace's events.                                                         |
| `private.rate_limit_buckets`         | Hashed fixed-window counters for auth rate limiting.                                                                                                                                         |
| `public.ensure_personal_workspace()` | Idempotent provisioning for the caller. The signup trigger on `auth.users` does the same thing automatically.                                                                                |
| `public.consume_rate_limit()`        | Service-role only.                                                                                                                                                                           |

## Implemented model (Phase 2: accounts and ledger, see ADR 0003)

| Object                    | Notes                                                                                                                                                                                                                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accounts`                | Bank, cash, credit card, loan, investment, and other asset/liability accounts. No stored balance. Type and workspace can't change; archived accounts keep their history.                                                                                                                                |
| `payment_instruments`     | UPI, debit card or other payment methods, linked to an active **bank** account. Stores a label and, for debit cards, the last 4 digits only. Never holds a balance.                                                                                                                                     |
| `journal_entries`         | One row per posted event (with event type and idempotency key). Immutable except `posted → reversed`; a journal can be reversed at most once.                                                                                                                                                           |
| `ledger_entries`          | Double-entry lines (`debit`/`credit`, paise > 0). Append-only. Each journal balances, checked at commit for every role.                                                                                                                                                                                 |
| `account_balances` (view) | Derived natural-sign balance per account, with paise sent as text. `security_invoker`, so the caller's RLS applies.                                                                                                                                                                                     |
| Posting RPCs              | `create_account`, `archive_account`, `create/archive_payment_instrument`, `record_income`, `record_expense`, `record_transfer`, `pay_credit_card`, `record_loan_disbursement`, `record_loan_repayment`, `record_investment_purchase`, `record_investment_sale`, `reconcile_account`, `reverse_journal`. |

## Implemented model (Phase 3: categories, refunds, reporting, see ADR 0004)

| Object                                     | Notes                                                                                                                                                                   |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `categories`                               | System categories (`workspace_id` NULL, read-only for everyone) plus custom categories per workspace; one level of subcategories. Archived ones keep their history.     |
| `ledger_entries.category_id`               | Only on `income`/`expense` lines. A trigger checks the kind matches and the scope is system or the same workspace.                                                      |
| `journal_entries.refund_of`                | Links a refund to its original expense. Immutable.                                                                                                                      |
| `record_refund`                            | Restores the original funding account (or reduces the card liability) and reduces the original category. Capped at the amount still refundable; the original is locked. |
| `transactions` (view)                      | One row per journal with its total (as text), accounts and category. `security_invoker`. Used for search, filters and pagination.                                       |
| `cash_flow_by_month`, `totals_by_category` | `SECURITY INVOKER` reports over income and expense lines only. Transfers, card bill payments and principal are excluded by construction; refunds and reversals net out. |
| `create_category`, `archive_category`      | Owners and admins only.                                                                                                                                                 |

Every posting RPC:

- checks the caller's workspace role
- validates account types for the event
- is idempotent per key
- writes an audit row without amounts or descriptions

**Invariants enforced in the database:**

- One active membership per user per workspace.
- Exactly one active owner, matching `workspaces.owner_id`. This is checked at commit, so ownership can be transferred atomically.
- A Personal workspace has exactly one member: its owner.
- A Duo has at most 2 active members. The workspace row is locked, so concurrent joins serialize.
- A removed membership is never reactivated; rejoining creates a new row.
- A closed workspace accepts no new members.

The invariant triggers run as `SECURITY DEFINER`, so they always evaluate against every row, never the caller's RLS-filtered view.

**Access model:**

- Clients get `SELECT` only on workspaces, memberships and audit logs.
- Every mutation goes through trusted `SECURITY DEFINER` functions. Phase 4 adds the shared-workspace and invitation functions.
- RLS helpers (`private.is_active_member`, `private.has_workspace_role`) only answer questions about `auth.uid()`.

## Rules for new migrations

- Enable RLS on every table exposed through the API, and **explicitly revoke**
  Supabase's default grants (`revoke all … from public, anon, authenticated`)
  before granting the minimum needed.
- `SECURITY DEFINER` functions use `set search_path = ''` and fully qualified names.
- Revoke `EXECUTE` on new functions from `public, anon, authenticated` unless intended.
- Money columns are `BIGINT` paise, never `numeric`, `real` or `double precision`.
- Ledger writes go through trusted, atomic database functions only.
- Add tests in `tests/` for every new policy and invariant. Run `npm run test:db`.
- Never point `db push`, `db reset` or seed commands at production.

## Applying and verifying migrations (development project)

```bash
npm run db:push -- --dry-run   # what would be applied
npm run db:push -- --yes       # apply (the CLI requires explicit consent)
npm run db:types               # regenerate src/types/database.ts
npm run db:inspect             # read-only RLS / grants / functions audit
npm run test:db:remote         # security tests + API checks on the real DB
```

These read `SUPABASE_DB_URL` from `.env.local`. The connection string is
never echoed, and special characters in the password are encoded
automatically. The remote security tests roll back all of their changes. The
API checks reuse two synthetic `rls-api-*@example.test` users.

Or, with Docker: `npx supabase start` followed by `npx supabase db reset`.

One test (`ensure_personal_workspace repairs a user created without
provisioning`) runs only in PGlite. It disables a trigger on `auth.users`,
which the hosted `postgres` role does not own.
