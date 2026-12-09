# 0007: Phase 6 budgets and savings goals

- **Status:** Accepted (2026-12-09, with Q1–Q5 answered as recommended)
- **Date:** 2026-12-09
- **Area:** accounting, database, reporting, shared workspaces

## Context

Phase 6 (`docs/DEVELOPMENT_ROADMAP.md`) delivers:

- Personal and shared budgets
- savings goals and contributions to them

The acceptance test is that transfers and contributions never count as
consumption spending. The binding rules are in:

- `docs/PRD.md` §5.8: monthly and custom-period budgets, Personal and
  shared, category and overall limits, used / remaining / utilization,
  configurable warning thresholds, and transfers and contributions left
  out of spending.
- `docs/PRD.md` §5.9: Personal and shared goals, a target amount and
  date, contributions and progress, contributions linked to funding
  accounts, and transfers to savings never counted as expenses.
- `docs/PRD.md` §5.3: dashboards show budget progress and goals.
- `docs/DATABASE_SCHEMA.md` §6: `budgets`, `budget_categories`,
  `savings_goals`, `savings_contributions`.
- `docs/API_SPECIFICATION.md`: goal contributions "must create
  appropriate ledger effects".

What earlier phases give us:

- Only `expense` ledger lines are spending. Transfers, contributions,
  money paid for a shared space and settlements never post one, so they
  are already excluded.
- Refunds credit the `expense` line of the original category.
- Categories are system-wide or per workspace, with one parent level.
- Every write goes through a role-checked RPC; clients have no write
  grants.

## Decision

### 1. Budgets are plans, not ledger records

A budget is configuration. It posts nothing. What has been spent is always
**derived from the ledger**, never stored, so it can't drift from the
transactions.

| Table               | Columns                                                                                                                                                                                                                                  |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `budgets`           | `id`, `workspace_id`, `name`, `period` (`monthly` / `custom`), `starts_on`, `ends_on` (custom only), `overall_limit_paise` (optional), `warn_at_percent` (1–100, default 80), `status` (`active` / `archived`), `created_by`, timestamps |
| `budget_categories` | `budget_id`, `workspace_id`, `category_id` (an expense category usable in the workspace), `limit_paise`; one row per category                                                                                                            |

- **Monthly** budgets apply to every calendar month from `starts_on`
  onwards. **Custom** budgets cover one fixed range of dates. Months
  follow `effective_date`, which is already a local calendar date.
- A budget needs an overall limit, at least one category limit, or both.
  Limits are 1 paisa to ₹10 lakh crore, the same as every other amount.
  Category limits may add up to more than the overall limit; the UI
  points this out but doesn't refuse it.
- **Editing:** a budget can be renamed, and its limits, threshold and
  categories changed. Every edit is audited. A monthly budget's new limits
  apply to every month, including past months when you look back at them.
  This is a plan, not history; the spending itself never changes.
- **Ending a budget:** it is archived, never deleted.
- **Who manages them:**
  - Personal: the owner.
  - Shared: owners and admins. Every member can see them (_Q5_).
- **RPCs:** `create_budget`, `update_budget`, `archive_budget`.

### 2. What counts as spending

For a budget and a date range, the database function
`budget_progress(budget_id, from, to)` (`SECURITY INVOKER`, so RLS
applies) returns one row per category limit plus the overall row. Each
row gives:

- **used:** expense debits minus expense credits, from `expense` lines in
  the budget's workspace with `effective_date` in the range.
- **remaining:** limit minus used, which can go below zero.
- **utilization:** in basis points (whole hundredths of a percent).
- **state:** `under`, `warning` (at or above the threshold) or `over`
  (above 100%).

Rules:

- **Refunds** reduce spending in the period of the refund date, like the
  reports do.
- **Reversals** are _open question Q1_.
- A **category limit** includes its subcategories. A parent category
  limit counts spending on its children.
- **Uncategorised spending** counts towards the overall limit only.
- **Shared budgets** count the shared space's expense lines. That
  includes the full amount of split expenses, because the space spent it
  once.
- **Personal budgets** count only Personal expense lines. Money paid for a
  shared space, contributions and settlements have no expense line, so
  they never count. Your share of shared spending is shown in the space
  (ADR 0006), not in your Personal budget.
- **Transfers, credit-card bill payments, loan principal and investment
  purchases** have no expense line either, so they never count. Interest
  and fees, which are expenses, do count. This is the Phase 6 acceptance
  test.

The arithmetic is integer paise and basis points. The same function
backs the budgets page and the dashboard card, so they always agree.

### 3. Savings goals

| Table                   | Columns                                                                                                                                                                                                                          |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `savings_goals`         | `id`, `workspace_id`, `name`, `target_paise`, `target_date` (optional), `account_id`: the bank, cash or other asset account where the savings are kept, `status` (`active` / `completed` / `archived`), `created_by`, timestamps |
| `savings_contributions` | `id`, `workspace_id`, `goal_id`, `journal_id` (unique), `member_id`, `kind` (`deposit` / `withdrawal`), `amount_paise`, `created_at`                                                                                             |

The accounting model is _open question Q3_. Recommended, option (a):

- **A deposit is a transfer.** `contribute_to_goal(goal, from_account,
amount, date, note, key)` posts an ordinary `transfer` journal: debit
  the goal's savings account, credit the funding account. It also writes
  a `savings_contributions` row linking that journal to the goal. A
  transfer is never income or expense, so saving is never counted as
  spending (`PRD` §5.9).
- **A withdrawal is the opposite transfer.** It can't take out more than
  the goal holds.
- **Progress** is deposits minus withdrawals, counting only journals that
  are still posted. Reversing a deposit's transfer with the ordinary
  reversal removes it from progress automatically.
- **Several goals may share one savings account.** If the account's
  balance falls below what its goals add up to (for example, because you
  spent from it), the goals page shows a warning. Nothing is blocked,
  because the money is really in the account.
- **Completing a goal** is a manual step; reaching the target shows a
  prompt. Completed and archived goals stop taking contributions, and
  their history stays.
- **Pace:** with a target date, the goal shows the monthly amount still
  needed, using whole paise and rounding up.
- **Shared goals:**
  - The savings account and the funding account are both pooled accounts
    of the space.
  - `member_id` records who made the deposit.
  - Putting **Personal** money towards a shared goal is _open question
    Q4_.
- **Who can do what:** in Personal, the owner. In a shared space, owners
  and admins create and edit goals, and any member can deposit or
  withdraw (_Q5_).

### 4. Security and integrity

- **RLS:** active members can read their workspace's rows. There are no
  client write grants; writes go through `SECURITY DEFINER` RPCs that
  check the role, and closed workspaces refuse writes.
- **Category and account checks:** foreign keys plus checks make sure
  every category and account belongs to the same workspace (or is a
  system category) and is the right kind or type.
- **`savings_contributions` is append-only.** Its journal can't be a
  reversal, and the reversal of a goal transfer is picked up through the
  journal's status.
- **Audit events:** `budget.created`, `.updated` and `.archived`;
  `goal.created`, `.updated`, `.completed` and `.archived`;
  `goal.deposit` and `goal.withdrawal`.
- **Realtime:** `budgets`, `budget_categories`, `savings_goals` and
  `savings_contributions` get the content-free notification trigger.
- **Idempotency:** deposits and withdrawals take a client key, like every
  other posting. Creating a budget or goal also takes one.

### 5. Routes and UI

- **`/budgets` and `/spaces/[id]/budgets`:**
  - a list of budgets with progress bars for the current period
  - a "Previous / Next period" switch for monthly budgets
  - each state shown in words and colour, for example "₹4,200 of ₹5,000
    used · 84% · Near limit"
  - create and edit forms with category limits and the warning threshold
- **`/savings` and `/spaces/[id]/savings`:**
  - goals with progress, the target date and the monthly amount needed
  - deposit and withdraw forms
  - the history of deposits and withdrawals, each linked to its transfer
- **Dashboards:** Personal and shared dashboards gain a "Budgets" card
  (the most-used budgets this month) and a "Savings goals" card.
  `/overview` keeps one card per workspace with no cross-workspace totals.
- **Navigation:** "Budgets" is enabled, "Savings" is added, and the space
  tab bar gains "Budgets" and "Savings".

## Resolved questions

Approved on 2026-12-09: **Q1 (a)**, **Q2 (a)**, **Q3 (a)**, **Q4 (a)** and
**Q5 (a)**. The options as proposed are kept below for the record.

### Options as proposed

- **Q1. Reversed transactions in budgets.**
  - **Option (a), leave both out (recommended).** A reversed transaction
    and its reversal both drop out of budgets, whatever their dates. A
    mistake entered in November and reversed in December counts in
    neither month. The category chart on the dashboard keeps its Phase 3
    rule (each line on its own date), so the two can differ for that
    month. The budgets page says so.
  - **Option (b), the same rule as the reports.** Each line counts on its
    own date. November stays over budget for good, and December shows
    extra room.
- **Q2. Unused budget in a month.**
  - **Option (a), no rollover (recommended).** Each month starts from its
    limit.
  - **Option (b), roll over.** Unused or overspent amounts carry into the
    next month. This needs the carry rules defined for edits and archived
    months.
- **Q3. What a savings goal is.**
  - **Option (a), deposits are transfers tagged to the goal
    (recommended).** As in §3. Progress belongs to the goal, several goals
    can share an account, and the ledger effect is a real, reversible
    transfer.
  - **Option (b), a goal is an account.** Progress is the account's
    balance, with no contribution table. It is simpler, but it allows one
    goal per account and can't show deposits per member.
- **Q4. Personal money towards a shared goal.**
  - **Option (a), yes, in one step (recommended).** A deposit from one of
    your Personal accounts posts the Phase 4 linked contribution (your
    Personal side plus the shared `member_contribution`) into the goal's
    savings account, and tags it to the goal. It is reversed as a pair,
    by you only, as in ADR 0005 Q2.
  - **Option (b), two steps.** Record a contribution into a pooled account
    first, then deposit from that account into the goal.
- **Q5. Who manages shared budgets and goals.**
  - **Option (a), owners and admins manage, every member deposits and
    withdraws (recommended).** This matches accounts in Phase 4.
  - **Option (b), any member manages too.**

## Alternatives considered

- **Storing "spent so far" on the budget.** Rejected: it duplicates
  ledger data and can drift from it. Deriving it is cheap at personal
  scale, and it never disagrees with the transactions.
- **A separate "savings" event type or nominal.** Rejected: moving money
  into savings is a transfer between your own accounts. A new type would
  add reporting special cases with nothing to gain.
- **Treating goal deposits as earmarks with no ledger effect.** Rejected:
  the API specification asks for ledger effects, and an earmark can't be
  tied to the money actually moving.
- **Budget alerts by email or push.** Deferred. Phase 6 shows the warning
  states in the app only.

## Consequences

**Positive:**

- Budgets can't disagree with the ledger, and the acceptance rule holds
  by construction: only `expense` lines count.
- Goal deposits are ordinary transfers, so balances, reports and
  reversals work unchanged.
- Every write is still a role-checked RPC with an audit entry.

**Negative:**

- With Q1 (a), budget figures and the dashboard category chart can
  differ for a month that has a reversal from a later month. The budgets
  page explains this.
- Personal budgets leave out your share of shared spending. This is
  consistent with ADR 0006, but some users may expect it there.
- A goal's progress can be more than its account holds if money is spent
  from that account directly. The goals page warns when this happens.
