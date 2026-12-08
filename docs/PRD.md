# Product Requirements Document (PRD)

## 1. Product summary

A premium, responsive web application for personal money management and
collaborative finance. Users manage private finances and can create/join
Duo and Group workspaces. Each workspace has isolated records, members,
permissions, accounts, transactions, budgets, and reporting.

## 2. Goals

-   Give users a reliable view of available balance and net worth.
-   Record income, expenses, transfers, contributions, liabilities, and
    investments accurately.
-   Support private personal finances alongside shared financial spaces.
-   Support pooled shared accounts and expense splitting as distinct
    workflows.
-   Provide CSV import with mapping, validation, preview, and duplicate
    detection.
-   Synchronize shared workspace changes near-real-time.
-   Deliver a minimalist premium responsive experience.

## 3. Non-goals

-   AI assistant, AI-generated recommendations, predictive insights, or
    AI expense detection.
-   Direct bank/UPI/payment network integrations.
-   Executing payments or transferring real money.
-   Brokerage integrations or automatic market prices.
-   Native iOS/Android applications.
-   Bills/subscriptions in the initial MVP.

## 4. Users and workspaces

### 4.1 User

An authenticated independent person with a profile and one private
Personal workspace. A user may join multiple shared workspaces.

### 4.2 Personal workspace

Private by default. Only its owner can access its financial records. It
cannot be made visible to shared workspace members by virtue of
membership in another workspace.

### 4.3 Duo workspace

A shared space for exactly two active members. It supports pooled
accounts, shared transactions, budgets, goals, expense splits, and
settlements.

### 4.4 Group workspace

A shared space for multiple members. It supports the same core
shared-finance operations as Duo.

### 4.5 Roles

-   Owner: full control, ownership transfer, closure, member and role
    administration.
-   Admin: manage members/settings and authorized shared operations; no
    access to Personal spaces.
-   Member: access and operations allowed by workspace policy.

## 5. Core modules and requirements

### 5.1 Authentication and profile

-   Registration, login, logout, email verification, password recovery.
-   Profile and preference management.
-   Secure sessions and protected routes.
-   Account export and deletion workflow.

### 5.2 Workspace management

-   Create Personal (provisioned automatically), Duo, and Group
    workspaces.
-   Switch workspace and show current workspace context clearly.
-   Invite via email and secure invitation link.
-   Accept, decline, revoke, expire, and resend invitations.
-   Manage roles and remove members.
-   Record membership and role changes in audit history.

### 5.3 Dashboard

-   Combined overview across spaces the user is authorized to access.
-   Separate Personal, Duo, and Group dashboards.
-   Available balance and net worth shown as distinct metrics.
-   Bank and cash breakdown.
-   Monthly income and expense summary.
-   Recent transactions, budget progress, category charts, goals and
    shared-space summaries.
-   Combined overview must not imply ownership of shared funds or merge
    personal and shared balances into one available-balance figure.

### 5.4 Account management

Account categories: - Bank account: money-holding asset. - In-hand cash:
money-holding asset. - Credit card: liability account. - Loan: liability
account. - Investment account/holding: investment asset. - Shared pooled
account: asset owned by the relevant shared workspace.

UPI and debit cards are payment instruments linked to bank accounts, not
independent money-holding accounts. A true stored-value wallet may be
configured as a separate asset account only when it represents a
distinct balance.

Account features: - Create, edit, archive, and reconcile accounts. -
Opening balance with effective date. - Account-level transaction
history. - Optional display name and institution label; do not collect
online banking credentials. - Link payment instruments to a bank
account. - Record credit limits and outstanding credit-card liabilities
where useful.

### 5.5 Transactions

Types: income, expense, transfer, shared contribution, refund,
credit-card purchase/payment, loan repayment, investment purchase/sale,
and adjustment.

Fields include workspace, transaction date/time, amount in paise,
description, category, subcategory, source/destination account, payment
instrument, notes, attachment references, creator, updater, status, and
audit metadata.

Features: - Manual create/edit. - Search, filter, sort, pagination. -
Category management. - Receipt attachment. - Reversal/correction rather
than destructive deletion of posted records. - Recurring transaction
rules in a later MVP increment. - CSV import/export.

### 5.6 Pooled shared accounts

-   Shared workspace can create one or more pooled accounts.
-   Contributions add funds to the pooled account and retain contributor
    attribution.
-   Shared expenses reduce the pooled account.
-   Account balance is derived from ledger activity and opening balance.
-   Contributions are funding flows, not income for
    operating-performance analytics.
-   A contribution from a member's personal account to a shared pooled
    account is represented as linked source and destination ledger
    effects, with clear visibility limited to the relevant owner/member
    and shared workspace policy.

### 5.7 Expense splitting

Support: - Equal split. - Exact amount per participant. - Percentage
split. - Custom weighted split. - Excluded participants. - Unequal
shares. - Deterministic remainder allocation in paise. - Partial and
full settlements. - Member-level balances and settlement history.

The person who paid, the participants, and the source account must be
recorded distinctly. A split is an obligation/allocation, not a second
payment.

### 5.8 Budgets

-   Monthly and custom-period budgets.
-   Personal and shared workspace budgets.
-   Category and overall limits.
-   Used, remaining, and utilization metrics.
-   Configurable warning thresholds.
-   Exclude transfers and contributions from consumption-spend totals.

### 5.9 Savings goals

-   Personal and shared goals.
-   Target amount/date.
-   Contributions and progress.
-   Link contributions to funding accounts where appropriate.
-   Avoid counting transfers to savings as expenses.

### 5.10 Analytics

-   Daily, weekly, monthly, yearly and custom date ranges.
-   Income, consumption expenses, cash flow, and net worth trends.
-   Category and account breakdowns.
-   Workspace-specific reporting.
-   Combined overview with clearly separated Personal, Duo and Group
    totals.
-   CSV export.
-   No AI-generated insights or predictions.

### 5.11 Investments

-   Manual holdings and transactions.
-   Asset class, name, units/quantity, cost basis, acquisition date,
    current valuation and valuation date.
-   Realized and unrealized gain/loss calculations.
-   Investment purchases transfer value from cash/bank to investment
    assets; they are not ordinary consumption expenses.
-   No brokerage or market-data integrations initially.

### 5.12 CSV import

-   Upload CSV.
-   Map columns to supported fields.
-   Preview normalized rows.
-   Validate dates, amounts, categories, and accounts.
-   Detect likely duplicates.
-   Allow user review before commit.
-   Show accepted, skipped, and rejected row counts with row-level
    reasons.
-   Import in a controlled batch; avoid partial silent imports.
-   Never execute imported records without explicit user confirmation.

### 5.13 Near-real-time updates

-   Shared transaction, contribution, settlement, account, and
    membership changes should propagate to authorized active members.
-   Re-fetch authoritative records/balances after realtime
    notifications.
-   Realtime is a notification/synchronization mechanism, not the source
    of financial truth.
-   Handle reconnects and missed events by reloading authoritative
    state.

### 5.14 Bills and subscriptions

Later phase. Do not block core MVP on this module.

## 6. UX requirements

-   Minimalist premium design.
-   Desktop and mobile responsive layouts.
-   Light and dark themes.
-   Workspace selector visible and unambiguous.
-   Quick-add transaction flow.
-   Accessible forms and keyboard navigation.
-   Loading, empty, error, offline/reconnect and success states.
-   Charts with accessible summaries.
-   Confirm destructive or high-impact actions.
-   Clear distinction between available balance, net worth, shared
    pooled balance, and amounts owed.

## 7. Non-functional requirements

-   Security and privacy by default.
-   Financial data integrity and auditability.
-   Strict tenant/workspace isolation.
-   Good performance on mobile networks.
-   Accessible UI.
-   Automated tests for financial calculations and permissions.
-   Database backups and restore procedure.
-   Observability without logging sensitive financial details.

## 8. MVP acceptance criteria

-   User can register, verify email, log in, and recover access.
-   User receives a private Personal workspace.
-   User can create accounts and opening balances.
-   Bank + cash available balance is correct; UPI/debit card do not
    duplicate balances.
-   User can record income, expense, transfer, credit-card
    purchase/payment, loan and investment events correctly.
-   User can create Duo and Group spaces and invite members.
-   Owner/Admin/Member permissions are enforced server-side and by RLS.
-   Shared pooled accounts and expense splitting work independently.
-   Settlements support partial and full payment.
-   Shared updates appear near-real-time for authorized members.
-   CSV import supports mapping, preview, validation, duplicate review,
    and confirmation.
-   Personal and shared dashboards remain distinct, with a combined
    overview.
-   Financial invariants and cross-workspace access tests pass.
