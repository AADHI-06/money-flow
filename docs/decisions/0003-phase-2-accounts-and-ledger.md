# 0003: Phase 2 accounts, payment instruments, and ledger

- **Status:** Accepted (2026-11-25, with Phase 2 approval)
- **Date:** 2026-11-25
- **Area:** database, accounting

## Context

Phase 2 implements account types, opening balances, payment instruments,
ledger posting and reversal, available balance, net worth, and credit-card
and loan semantics (`docs/DEVELOPMENT_ROADMAP.md`). It follows
`docs/FINANCIAL_RULES.md` and `docs/DATABASE_SCHEMA.md` §2–3. A few points
those documents leave open are decided here.

## Decision

1. **Normal balances.**
   - Assets (`bank`, `cash`, `investment`, `other_asset`) and expenses are
     debit-normal.
   - Liabilities (`credit_card`, `loan`, `other_liability`), income and
     equity are credit-normal.
   - Balances are reported in natural sign: money held for assets, amount
     owed for liabilities.
2. **The ledger is the only source of balances.**
   - Opening balances are posted as `opening_balance` journals against a
     nominal **opening balance equity**.
   - No balance or opening amount is stored on `accounts`.
   - Corrections use reconciliation adjustments (reason required) or
     reversals, never edits.
3. **Nominal ledger targets.** Lines hit either an account or a nominal
   target: `opening_balance_equity`, `income`, `expense`, `adjustment`,
   `investment_gain`, or `investment_loss`. Phase 3 categories will refine
   income and expense lines without changing this structure.
4. **Typed posting functions instead of a generic "post lines" API.** Each
   event validates its account types, so the accounting rules are enforced in
   the database:

   | Function                     | Debit                                        | Credit                       | Notes                                                                                                           |
   | ---------------------------- | -------------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------- |
   | `record_income`              | money account                                | income                       |                                                                                                                 |
   | `record_expense`             | expense                                      | money account or credit card | Credit card gives `credit_card_purchase`. The optional UPI/debit instrument must be linked to the funding bank. |
   | `record_transfer`            | money account                                | money account                | Neither income nor expense.                                                                                     |
   | `pay_credit_card`            | card                                         | money account                | Not a second expense.                                                                                           |
   | `record_loan_disbursement`   | money account                                | loan                         |                                                                                                                 |
   | `record_loan_repayment`      | loan (principal) + expense (interest + fees) | money account                | Principal can't exceed what's outstanding.                                                                      |
   | `record_investment_purchase` | investment + expense (fees)                  | money account                |                                                                                                                 |
   | `record_investment_sale`     | money account (proceeds)                     | investment (cost basis)      | The difference is realized gain or loss. Cost basis can't exceed the holding.                                   |
   | `reconcile_account`          | adjustment                                   | adjustment                   | Brings the ledger to an actual balance, with a reason.                                                          |
   | `reverse_journal`            | mirror image                                 | mirror image                 | A journal can be reversed at most once; reversals can't be reversed.                                            |

   "Money accounts" are `bank`, `cash` and `other_asset`, for example a
   stored-value wallet. `other_asset` is not part of available balance.

5. **Invariants enforced for every role, including service role and
   superuser:**
   - Each journal balances, with at least 2 lines. A deferred constraint
     trigger checks this at commit.
   - Amounts are `> 0` and `≤ 10^15` paise.
   - Ledger lines are append-only.
   - Journals are immutable except for the single `posted → reversed`
     transition.
   - Composite foreign keys keep journals, lines, accounts and instruments
     inside one workspace.
6. **Roles.**
   - Owners and admins create and archive accounts and instruments, and
     reconcile.
   - Any active member can post.
   - Members may reverse only their own journals; owners and admins may
     reverse any.
   - Closed workspaces and removed members can't post.
7. **Idempotency.** Every write takes a key that is unique per workspace.
   Retries return the original record. Reusing a key for a different kind of
   operation is rejected. The UI creates the key on first submit and reuses it
   for retries.
8. **Money across the API.**
   - RPC arguments are integer paise. The UI converts with `paiseToRpc`,
     which refuses unsafe integers.
   - `account_balances` returns paise as **text**, so no client parses money
     as a float.
   - TypeScript uses `bigint` throughout.
9. **Payment instruments** store a label and, for debit cards only, the last 4
   digits. They link only to active bank accounts and never hold a balance.
10. **Audit.** Postings and account changes are audited with the event type
    and line count only, never amounts or descriptions (`docs/SECURITY.md`
    §8).
11. **Archived accounts** keep their history and balance (still counted in net
    worth) but accept no new postings, except reversals.

## Alternatives considered

- **Generic `post_journal` RPC for clients.** Rejected, because it is
  effectively arbitrary ledger insertion, which `FINANCIAL_RULES.md` §4
  forbids, and it pushes accounting rules into the UI.
- **Storing the opening balance on `accounts`.** Rejected, because it creates
  two sources of truth and risks double counting.
- **A cached balance column.** Deferred. Derived balances are fast enough at
  this scale. Any later cache must be a controlled projection, as
  `DATABASE_SCHEMA.md` §3 says.
- **Allowing negative opening balances.** Rejected. An overdraft can arise
  from postings, and reconciliation can set any actual balance.

## Consequences

- Recording transactions in the UI is Phase 3. The posting functions are
  already tested end to end (47 database tests, plus API checks on the dev
  project).
- Category-level reporting needs Phase 3 categories. Until then, expenses and
  income are single nominal buckets.
- Investment holdings and quantities are Phase 8. Phase 2 tracks investment
  value at cost basis through the ledger.

## Migration plan

`supabase/migrations/20261125090000_accounts_and_ledger.sql`, applied to the
dev project with `npm run db:push -- --yes`, followed by `npm run db:types`.
No data migration is needed. Rolling back on a dev database means dropping
the new objects in reverse order.
