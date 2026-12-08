# Database Schema Design

This is the logical starting model. Final SQL types, constraints,
indexes, RLS policies, and RPC contracts must be reviewed before
migration.

## 1. Identity and workspace

-   `profiles`: `id` references auth user, display name, avatar path,
    timezone, preferences.
-   `workspaces`: `id`, `type` (`personal|duo|group`), name, owner user
    ID, currency (`INR`), status, created/updated timestamps.
-   `workspace_members`: `workspace_id`, `user_id`, role
    (`owner|admin|member`), status, joined/removed timestamps; unique
    active membership per user/workspace.
-   `invitations`: workspace, normalized email (nullable for link
    invite), role to grant, token hash, expiry, accepted/revoked
    timestamps, created by.

Every authenticated user should have exactly one Personal workspace,
provisioned idempotently.

## 2. Accounts and instruments

-   `accounts`: workspace, name, type
    (`bank|cash|credit_card|loan|investment|other_asset|other_liability`),
    opening amount in paise, opening date, status, metadata.
-   `payment_instruments`: workspace, type (`upi|debit_card|other`),
    display label, linked bank account, optional masked label only;
    never store full card/UPI credentials.
-   `account_links`: relationships between accounts where needed,
    including credit-card payment relationships.

UPI and debit card instruments are not balance-bearing accounts. A real
stored-value wallet may be modeled as an asset account only when it
holds a distinct balance.

## 3. Ledger

-   `journal_entries`: workspace, effective date, description, source
    event type/id, status (`draft|posted|reversed`), idempotency key,
    creator.
-   `ledger_entries`: journal ID, account/category reference, side
    (`debit|credit`), amount paise, currency, optional member
    attribution.
-   Enforce journal balance using a trusted posting function/constraint
    strategy.
-   Posted entries are immutable.
-   Store account balances as derived values or controlled cached
    projections; ledger remains authoritative.

## 4. Transactions and categorization

-   `transactions`: workspace, journal reference, type, date/time,
    amount paise, description, category, payment instrument,
    source/destination account, creator/updater, status, original
    transaction reference for refunds/reversals.
-   `categories`: workspace or system scope, name, parent category,
    transaction direction/type, active flag.
-   `attachments`: workspace, transaction, private storage path,
    uploader, metadata.

## 5. Shared finance

-   `contributions`: workspace, pooled account, contributing member,
    source account (when applicable), amount, journal, timestamp.
-   `expense_splits`: workspace, expense transaction, payer/member,
    total amount, split method, status.
-   `split_participants`: split, member, share paise, settled paise,
    allocation metadata.
-   `settlements`: workspace, payer, payee, amount paise, date,
    method/reference, journal, status.
-   `pooled_accounts` may be represented by `accounts.type` and explicit
    account ownership semantics; avoid duplicating account records.

## 6. Budgets and goals

-   `budgets`: workspace, name, period start/end, total limit paise,
    creator, status.
-   `budget_categories`: budget, category, limit paise.
-   `savings_goals`: workspace, name, target paise, target date, status.
-   `savings_contributions`: goal, account, member, amount paise,
    journal.

## 7. Investments

-   `investment_holdings`: workspace, asset name/class, quantity
    representation, cost basis paise, valuation paise, valuation date,
    metadata.
-   `investment_transactions`: holding, type
    (`buy|sell|fee|income|adjustment`), quantity, price/cost paise,
    linked journal.

Quantity/price precision must be explicitly chosen and tested; monetary
values remain integer paise.

## 8. Imports and audit

-   `import_batches`: workspace, filename metadata, mapping, status,
    totals, creator.
-   `import_rows`: batch, row number, normalized payload, validation
    status, duplicate candidate, error details.
-   `audit_logs`: workspace, actor, action, entity type/id, timestamp,
    safe metadata; avoid storing secrets or unnecessary financial
    payloads.

## 9. Required indexes and constraints

-   Index workspace ID plus transaction date.
-   Index ledger account and journal references.
-   Unique idempotency key in the correct scope.
-   Unique normalized invitation token hash.
-   Foreign keys ensure all related records belong to the same workspace
    (use composite keys or trusted RPC validation).
-   Check positive amounts for posted entries.
-   Prevent invalid membership roles and workspace types.
-   Enforce Duo active-member limit.
-   Enforce owner membership consistency.
-   Enforce journal balance through controlled posting logic.
-   Use `NUMERIC` only for non-money quantities where justified; money
    uses integer paise.

## 10. RLS

Enable RLS for every user-facing table. Personal workspace access is
owner-only. Shared workspace access requires active membership. Writes
require role/operation authorization. Ledger writes should be restricted
to trusted server/database functions. Test RLS with at least two users
across Personal, Duo, and Group spaces.
