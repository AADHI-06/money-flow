# 0009: Phase 8 analytics and manual investments

- **Status:** Accepted (2026-12-09, with Q1–Q6 answered as recommended)
- **Date:** 2026-12-09
- **Area:** accounting, database, reporting, UI

## Context

Phase 8 (`docs/DEVELOPMENT_ROADMAP.md`) delivers cash flow, category, net
worth and comparison reports, plus manual investment holdings and their
transactions. The acceptance test is that **reports reconcile to the
ledger**. The binding rules are in:

- `docs/PRD.md` §5.10: daily, weekly, monthly, yearly and custom ranges;
  income, consumption expenses, cash flow and net worth trends; category and
  account breakdowns; workspace-specific reporting; a combined overview with
  Personal, Duo and Group kept apart; CSV export; no AI insights or
  predictions.
- `docs/PRD.md` §5.11: manual holdings and transactions with asset class,
  name, units, cost basis, acquisition date, current valuation and valuation
  date; realized and unrealized gain or loss; purchases move value from
  cash or bank into investments and are not spending; no brokerage or
  market-data integrations.
- `docs/DATABASE_SCHEMA.md` §7: `investment_holdings` and
  `investment_transactions` (`buy`, `sell`, `fee`, `income`, `adjustment`),
  with quantity and price precision "explicitly chosen and tested".
- `docs/FINANCIAL_RULES.md` §2: net worth = bank + cash + investments + other
  assets − liabilities, shown apart from available balance; combined
  overview sections are never added together in a way that implies the user
  owns a group's assets.
- `docs/API_SPECIFICATION.md`: analytics summary, cash flow, categories and
  net worth per workspace.

What earlier phases give us:

- The ledger already records investments at cost. `record_investment_purchase`
  debits an `investment` account (fees go to expense), and
  `record_investment_sale` credits it with the cost basis the caller supplies.
  The difference is posted to the `investment_gain` or `investment_loss`
  nominal. An investment account's ledger balance is therefore the **cost**
  of what it still holds.
- `cash_flow_by_month` and `totals_by_category` (Phase 3) feed the dashboard.
  Each ledger line counts on its own date, so a reversal in a later month
  shows in that month.
- The system categories include Dividends, Interest earned and Fees &
  charges.
- `/investments` is still a placeholder page.

## Decision

### 1. Investments: holdings inside investment accounts

- **Holdings:** a holding belongs to one `investment` account (for example a
  demat or mutual fund account) and has:
  - a name
  - an asset class: shares, mutual fund, ETF, bond, fixed deposit, PPF, EPF,
    NPS, gold or other
  - its units, the cost basis still held, and its acquisition date (the date
    of the first purchase).
- **Recorded through new RPCs**, each posting one journal with the existing
  posting function and tagging it in `investment_transactions` (the same
  pattern as savings goals in ADR 0007):

  | RPC                     | Ledger effect                                                                                                            |
  | ----------------------- | ------------------------------------------------------------------------------------------------------------------------ |
  | `buy_holding`           | As `record_investment_purchase`. Fees go to expense, category Fees & charges.                                            |
  | `sell_holding`          | As `record_investment_sale`. The cost basis is worked out from the holding (_Q2_), never typed in.                       |
  | `record_holding_income` | Dividends or interest paid into a money account: `income`, category Dividends or Interest earned (_Q5_).                 |
  | `adjust_holding`        | Corrects units only (for example a bonus issue or split), with a reason. Nothing is posted, because cost doesn't change. |

  Reversing a holding's journal goes through `reverse_journal` as usual. A
  trigger keeps the holding's units and cost in step, and refuses a reversal
  that would leave negative units.

- **Units** (_Q3_): stored as `BIGINT` with 6 decimal places (1 unit =
  1,000,000). Money stays integer paise. Prices are never stored; they are
  derived as amount ÷ units for display only.
- **Valuations:** `investment_valuations` keeps a history: holding, date and
  total value in paise. You enter either the total value, or a price per
  unit (the value is then units × price, rounded half up to the paisa).
  Valuations are notes about market value; they post nothing to the ledger
  (_Q1_).
- **Gains:**
  - **Unrealized** = latest valuation − cost basis held.
  - **Realized** = the `investment_gain` minus `investment_loss` lines of
    the holding's sales.
- **Older balances:** money already in an investment account outside any
  holding (an opening balance, or a Phase 2 purchase) shows as "Not in a
  holding", so the holdings plus that line always equal the account's ledger
  balance. Existing data isn't changed.
- **Who:** owners and admins create, edit and archive holdings. Any member
  buys, sells, records income and adds valuations, as with other entries.

### 2. Analytics

A new **Analytics** page for each workspace (`/analytics`,
`/spaces/<id>/analytics`), with:

- **Range:** this month, last month, this financial year (April–March),
  last 12 months, or custom dates.
- **Grouping:** by day, week (Monday start), month or year. At most 400
  groups; a longer range is grouped more coarsely.
- **Income, consumption expenses and cash flow** (_Q4_), with
  - the same figures for the previous period of the same length, and for
    the same period a year earlier
  - plain-words differences, for example "₹4,200.00 more than last month".
- **By category:** income and expenses, with main categories including
  their subcategories. Uncategorised entries are shown as such.
- **By account:** expenses by the account they were paid from, and income by
  the account it was paid into.
- **Net worth over time,** month by month:
  - **at cost,** from ledger balances as of each month end
  - **at market value,** where each holding's latest valuation on or before
    that date replaces its cost
  - available balance, shown separately.

How it's built:

- **SQL:** `SECURITY INVOKER` functions, so RLS applies. Names include
  `analytics_flows`, `analytics_by_category`, `analytics_by_account`,
  `net_worth_series` and `holding_positions`.
- **Counting rules:** income and expenses come only from `income` and
  `expense` ledger lines, as in Phase 3. Each line counts on its own date,
  and reversals count where they fall. Transfers, contributions, savings,
  card bill payments, loan principal, investment purchases and settlements
  never count.
- **Investment gains:** realized gains and losses are a separate line, not
  income or spending.
- **Reconciliation:** the DB tests check every report against sums taken
  directly from `ledger_entries`. Net worth at cost must equal the sum of
  `account_balances` as of the same date. The page shows "Matches your
  ledger" only when the totals agree.
- **Export:** the page has an "Export CSV" button for the report on screen,
  built with the Phase 7 escaping helpers.

### 3. Combined overview

`/overview` keeps one section for each workspace. Each section gains its net
worth at market value and this month's cash flow. Sections are never added
together (_Q6_).

### 4. Dashboards

Dashboards keep their Phase 3 cards. The net worth card adds "at market
value" when any holding has a valuation, plus a link to Analytics.

## Resolved questions

Approved on 2026-12-09: **Q1 (a)**, **Q2 (a)**, **Q3 (a)**, **Q4 (a)**, **Q5 (a)**
and **Q6 (a)**. The options as proposed are kept below for the record.

### Options as proposed

- **Q1. Market value in net worth.**
  - **Option (a), memo valuations (recommended).** The ledger stays at
    cost, so it reconciles exactly. Market value and unrealized gains are
    shown next to it, labelled as estimates from your own valuations.
  - **Option (b), post revaluations.** Revaluation journals would move the
    investment account to market value. Net worth would be a single number,
    but the ledger would carry unrealized gains, and every new valuation
    would post an entry.
- **Q2. Cost of units sold.**
  - **Option (a), average cost (recommended).** Cost per unit = cost held ÷
    units held. It's simple, deterministic and works for every asset class.
    It isn't a tax computation, and the page says so.
  - **Option (b), first in, first out by purchase lot.** This is closer to
    Indian capital gains rules for shares and funds, but it needs lot
    tracking and more ways to get things wrong.
- **Q3. Unit precision.**
  - **Option (a), 6 decimal places as `BIGINT` (recommended).** That covers
    mutual fund units (3–4 decimals), fractional gold and shares.
  - **Option (b), 3 decimal places.** Simpler, but too coarse for some
    funds.
- **Q4. What "cash flow" means.**
  - **Option (a), income − consumption expenses (recommended).** The same
    as the dashboard. Moving money between your own accounts, investing or
    repaying loan principal doesn't change it.
  - **Option (b), money in and out of bank and cash accounts.** This would
    also count investing and loan repayments as outflows. It could be added
    later as a second view.
- **Q5. Where investment income goes.**
  - **Option (a), into a bank or cash account as income (recommended).** It
    is categorised Dividends or Interest earned and tagged to the holding.
    Reinvested payouts are entered as income followed by a buy.
  - **Option (b), into the investment account directly.** It mixes income
    into cost basis, so we'd need a separate "reinvested" kind.
- **Q6. A grand total on the combined overview.**
  - **Option (a), no (recommended).** Sections stay separate, as
    `FINANCIAL_RULES.md` §2 requires.
  - **Option (b), yes.** It would add a "your share" total, which needs
    ownership rules the product doesn't have.

## Alternatives considered

- **Market-data feeds for prices.** Out of scope (PRD §5.11): no brokerage
  or market-data integrations.
- **Storing prices or units as `numeric` or floats.** Rejected: money stays
  integer paise, and units use a fixed integer scale so rounding is
  deterministic.
- **One holding per investment account.** Rejected: a demat or fund account
  usually holds many investments.
- **Charts only, without numbers.** Rejected: every chart also has a table
  and text for accessibility and for reconciliation.
- **Forecasts or "insights".** Excluded: the PRD bans AI-generated insights
  and predictions.

## Implementation notes

Recorded during the build (2026-12-09):

- **Positions are derived, not stored.** §1 says a trigger keeps a
  holding's units and cost in step. Instead, `holding_positions` derives
  them each time from the holding's tagged journals that are still posted,
  plus unit adjustments, so they can't drift. A trigger on journal
  reversal (`private.check_holding_after_reversal`) refuses a reversal that
  would leave negative units or cost.
- **Unit adjustments** are for owners and admins only, like other changes
  to a holding's setup. Members buy, sell, record income and add
  valuations.
- **Archiving** is allowed only once a holding has no units and no cost.
- **Valuations** may be entered as a total or as a price per unit; the
  server multiplies by the units held now, rounding half up to the paisa.
- **Market value over time.** In `net_worth_series` a holding's valuation
  is used for a month end only if it is no older than the holding's last
  purchase, sale or adjustment on or before that date; otherwise the
  holding counts at cost.
- **By account.** Each income or expense line is attributed to the first
  account line on the other side of its journal. Lines with none (for
  example a split expense another member paid from their own account) show
  as "No account of this space".
- **Ranges.** Custom ranges are limited to 20 years. A grouping that would
  give more than 400 groups is made coarser, and the page says so. The
  net worth chart shows at least the 12 months ending with the range.
- **Comparisons.** Whole-month ranges compare with the same number of whole
  months before; other ranges with the same number of days. "Same period
  last year" turns 29 February into the 28th.
- **Reconciliation on the page.** "Matches your ledger" is shown when the
  category and account breakdowns add up to the totals and, for ranges
  ending today or later, net worth at cost equals today's account
  balances. The database tests check every report against sums taken
  directly from `ledger_entries`.
- **Export** writes an `export.analytics` audit entry, like the
  transactions export.

## Consequences

**Positive:**

- The ledger stays the single source of truth for every report. Market
  value is clearly an estimate, kept separate.
- Holdings can't drift from their accounts: units and cost are maintained
  by triggers from tagged journals, and anything outside a holding is shown,
  not hidden.
- Reports reuse the counting rules users already see on the dashboard.

**Negative:**

- Under Q1 (a), two net worth figures (at cost and at market value) need
  clear labels.
- Under Q2 (a), realized gains won't match a broker's FIFO capital gains
  statement.
- The phase adds several new tables and functions and needs a migration.
