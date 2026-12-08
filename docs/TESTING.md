# Testing Strategy

## 1. Unit tests

-   Paise parsing/formatting.
-   Available balance.
-   Net worth.
-   Ledger balancing.
-   Transfers.
-   Credit-card purchase and payment.
-   Loan principal and interest.
-   Investment purchase/sale.
-   Split allocation and remainder.
-   Settlement outstanding balances.
-   CSV normalization and validation.

## 2. Database/integration tests

-   Atomic posting and rollback.
-   Idempotency on retry.
-   Journal balance constraints.
-   Workspace ownership and membership.
-   Duo member limit.
-   Invitation expiry/revocation/single-use.
-   RLS for all sensitive tables.
-   Reversal and audit history.
-   Import batch commit behavior.

## 3. End-to-end tests

-   Register/login/recovery.
-   Create Personal account and transaction.
-   Create Duo and invite second member.
-   Create Group and invite multiple members.
-   Record pooled contribution and expense.
-   Create split and settle partially/fully.
-   Import CSV with mapping and duplicates.
-   Switch workspaces.
-   Verify dashboard and analytics.

## 4. Security test matrix

Use at least User A, User B, and User C: - A Personal is private from B
and C. - Duo A/B can access only authorized Duo data. - Group members
can access authorized Group data. - Non-member cannot access workspace
data. - Removed member loses access. - Member cannot elevate role. -
Admin cannot read Personal data. - Forged IDs do not bypass RLS.

## 5. Quality gates

Before merge: - Formatting passes. - Lint passes. - Typecheck passes. -
Unit/integration tests pass. - Relevant E2E tests pass. - Production
build passes. - Migration review passes. - No secrets in diff. -
Documentation and task status updated.

Never report a test as passing unless it was executed and the result
observed.
