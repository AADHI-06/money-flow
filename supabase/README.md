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

## Implemented model (Phase 4: shared workspaces, see ADR 0005)

| Object                              | Notes                                                                                                                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Workspace RPCs                      | `create_shared_workspace` (idempotent), `update_workspace`, `transfer_ownership` (old owner becomes admin), `close_workspace` (revokes pending invitations), `leave_workspace` (owners transfer first).            |
| Member RPCs                         | `change_member_role`, `remove_member`. Nobody acts on themselves or on an equal or higher rank; owner is never assignable. `workspace_member_directory` returns names and roles, never emails.                     |
| `invitations`                       | Hashed single-use tokens (SHA-256 of 244 random bits), 7-day expiry, optional email binding to a confirmed address. One outcome per row; one open invitation per email; Duo counting includes pending invitations. |
| Invitation RPCs                     | `create_invitation`, `revoke_invitation`, `resend_invitation` (new token), `preview_invitation`, `accept_invitation`, `decline_invitation`. The raw token is returned once and never stored.                       |
| `ledger_entries.member_id`          | Required on `member_contribution` lines; the member must belong to the workspace.                                                                                                                                  |
| `journal_entries.linked_journal_id` | On the Personal side of a contribution only, pointing at the shared journal. Immutable.                                                                                                                            |
| `record_contribution`               | Shared journal (Dr pooled account, Cr `member_contribution`) plus, with a source account, a Personal journal (Dr `contribution_to_shared`, Cr source). Never income or expense.                                    |
| `reverse_contribution`              | Reverses both sides together. Linked contributions: contributor only (Q2).                                                                                                                                         |
| `contributions_by_member`           | `SECURITY INVOKER` net totals per member.                                                                                                                                                                          |
| Realtime                            | Private Broadcast topic `workspace:<id>` with a SELECT-only policy for active members. Triggers send `{entity, op}` only and never fail the write.                                                                 |

Hosted Realtime creates the daily `realtime.messages` partitions when the
service starts. After a paused project is restored, broadcasts are dropped
(by design, without failing writes) until a client connects to Realtime.

## Implemented model (Phase 5: splits and settlements, see ADR 0006)

| Object                                                               | Notes                                                                                                                                                                                                                    |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `expense_splits`, `split_participants`                               | Who bears a member-paid shared expense. Allocation only, never ledger lines. Append-only; a split can only become `void`. Shares sum to the total, checked at commit.                                                    |
| `private.allocate_split`                                             | Equal, exact, percentage (basis points) and weights. Stable order is ascending user id; leftover paise by largest remainder. Mirrors `src/lib/money/splits.ts`; both run `tests/fixtures/split-allocation.json`.         |
| `record_split_expense`                                               | Shared journal (Dr `expense`, Cr `member_paid` with the payer) plus, with a source account, the payer's Personal journal (Dr `shared_balance`, Cr source; event `expense_for_shared`). The database computes the shares. |
| `reverse_split_expense`                                              | Reverses both sides and voids the split. Linked: payer only. `reverse_journal` and `record_refund` refuse split expenses (Q4).                                                                                           |
| `settlements`                                                        | Money paid between two members. No shared journal. Amount at most what is owed (serialised per workspace). Only the recorder reverses (Q3).                                                                              |
| `record_settlement`, `link_settlement_account`, `reverse_settlement` | Each party may link only their own Personal side (event `settlement`, `journal_entries.linked_settlement_id`). Never income or expense.                                                                                  |
| `member_balances`, `pairwise_balances`                               | `SECURITY INVOKER`, derived, never stored. Net balances sum to zero and agree with the pairwise view.                                                                                                                    |
| Realtime                                                             | `expense_splits` and `settlements` send content-free notifications.                                                                                                                                                      |

## Implemented model (Phase 6: budgets and savings goals, see ADR 0007)

| Object                                   | Notes                                                                                                                                                                                                                                                                                         |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `budgets`, `budget_categories`           | Plans only; nothing is posted. Monthly (from the first of a month) or custom range. Overall limit, category limits, or both. Archived, never deleted. Owners and admins manage (Q5).                                                                                                          |
| `budget_progress`                        | `SECURITY INVOKER`. Used = expense debits minus credits in the period, excluding reversed journals and reversals (Q1). A category limit includes its children; uncategorised spending counts only overall. Utilization in basis points; state `under` / `warning` / `over`. No rollover (Q2). |
| `savings_goals`, `savings_contributions` | A goal is kept in a bank, cash or other asset account. Movements are append-only tags on journals (Q3).                                                                                                                                                                                       |
| `deposit_to_goal`, `withdraw_from_goal`  | Deposits are `transfer` journals, or from the caller's Personal account into a shared goal, the Phase 4 linked contribution (Q4). Withdrawals can't exceed what the goal holds. Any member (Q5).                                                                                              |
| `private.check_goal_after_reversal`      | Refuses reversing a deposit that would leave its goal below zero, whatever the reversal path.                                                                                                                                                                                                 |
| `savings_goal_progress`                  | `SECURITY INVOKER`. Saved, deposited, withdrawn, the account balance and what all goals on that account hold.                                                                                                                                                                                 |
| Realtime                                 | `budgets`, `budget_categories`, `savings_goals` and `savings_contributions` send content-free notifications.                                                                                                                                                                                  |

## Implemented model (Phase 7: CSV import, see ADR 0008)

| Object                                                   | Notes                                                                                                                                                                                                                                               |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import_batches`, `import_rows`                          | Normalised rows only; the file is never stored. Rows are `ready`, `duplicate` or `invalid` (with reasons). Batches are `draft`, `committed`, `cancelled` or `reversed`. Drafts and cancelled batches are purged 7 days after creation.              |
| `account_import_mappings`                                | The column mapping last committed for each account.                                                                                                                                                                                                 |
| `create_import`                                          | Re-checks every value, matches categories by name (never creates them), flags duplicates of posted journals (same account, date, amount, direction) and of earlier rows. Owners and admins (Personal: the owner).                                   |
| `update_import_rows`, `commit_import`                    | Review choices are checked against the account (`private.import_choice_error`). Commit posts every included row through `record_expense` / `record_income` / `record_transfer` / `pay_credit_card` in one transaction, keys `import:<batch>:<row>`. |
| `cancel_import`, `purge_stale_imports`, `reverse_import` | Cancelling deletes a draft's rows. `reverse_import` reverses every still-posted journal of a batch, refusing while a refund of one is in place.                                                                                                     |
| Realtime                                                 | `import_batches` sends content-free notifications.                                                                                                                                                                                                  |

## Implemented model (Phase 8: investments and analytics, see ADR 0009)

| Object                                                                                 | Notes                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `investment_holdings`                                                                  | A holding belongs to one `investment` account. Units and cost are never stored: `holding_positions` derives them from tagged journals still posted, plus unit adjustments. Owners and admins create, rename and archive (only when empty).                                                      |
| `investment_transactions`                                                              | Append-only tags: `buy`, `sell`, `income` (each on one journal) and `adjustment` (units only, no journal, with a reason). Units are `BIGINT` with 6 decimal places (Q3).                                                                                                                        |
| `buy_holding`, `sell_holding`, `record_holding_income`, `adjust_holding`               | Buy: Dr investment, fees to expense (Fees & charges), Cr money account. Sell: average cost rounded half up (Q2), posted through `record_investment_sale`. Income: `record_income` into a money account, Dividends or Interest earned (Q5).                                                      |
| `private.check_holding_after_reversal`                                                 | Refuses a reversal that would leave a holding with negative units or cost (reverse the sale first).                                                                                                                                                                                             |
| `investment_valuations`, `add_valuation`                                               | Memo market values, append-only; never posted (Q1).                                                                                                                                                                                                                                             |
| `analytics_flows`, `analytics_by_category`, `analytics_by_account`, `net_worth_series` | `SECURITY INVOKER`. Income and expense from `income` / `expense` lines only, each on its own date; realized gains separate (Q4). At most 400 groups. Net worth at cost from the ledger at each month end; at market value with each holding's latest valuation no older than its last movement. |
| Realtime                                                                               | `investment_holdings`, `investment_transactions` and `investment_valuations` send content-free notifications.                                                                                                                                                                                   |

## Implemented model (Phase 10: account deletion, see ADR 0010 §7)

| Object                                                                           | Purpose                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `public.delete_my_account(p_confirm_email)`                                      | Checks the typed email; refuses while the caller owns an active shared space with other active members; closes shared spaces owned alone; leaves the rest; deletes the Personal workspace; audits `account.deleted` (no workspace, no PII). Idempotent. The app then deletes the auth user. |
| `private.purge_personal_workspace(ws)`                                           | The only way posted history is ever removed, and only for a Personal workspace. Not executable by any API role.                                                                                                                                                                             |
| `private.workspace_purges`, `private.purge_allowed(ws)`                          | A marker valid only in the transaction that wrote it. The append-only guard triggers (journals, ledger lines, audit logs, invitations, splits, settlements, goal movements, investment history) skip rows of a marked workspace.                                                            |
| Dropped FKs `workspaces.owner_id` and `workspace_members.user_id` → `auth.users` | Shared records keep a deleted user's id as attribution, like `audit_logs.actor_id`. Shown as "Former member".                                                                                                                                                                               |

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

## Applying and verifying migrations

```bash
npm run db:push -- --target dev --dry-run   # what would be applied
npm run db:push -- --target dev --yes       # apply (the CLI requires explicit consent)
npm run db:types                            # regenerate src/types/database.ts (dev)
npm run db:inspect -- --target dev          # read-only RLS / grants / functions audit
npm run test:db:remote -- --target dev      # security tests + API checks on the real DB
```

Every command needs `--target dev`, `staging` or `prod` and reads that
target's env file (`.env.local`, `.env.staging.local`,
`.env.production.local`). Before running, it checks the project's
fingerprint against `scripts/db-targets.json`; production also needs
`--confirm prod`, and remote tests refuse it. See `docs/OPERATIONS.md`. The connection string is
never echoed, and special characters in the password are encoded
automatically. The remote security tests roll back all of their changes. The
API checks reuse two synthetic `rls-api-*@example.test` users.

Or, with Docker: `npx supabase start` followed by `npx supabase db reset`.

One test (`ensure_personal_workspace repairs a user created without
provisioning`) runs only in PGlite. It disables a trigger on `auth.users`,
which the hosted `postgres` role does not own.
