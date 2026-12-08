# Financial Rules and Accounting Semantics

## 1. Currency and representation

-   Currency: INR only.
-   Persist money as integer paise in PostgreSQL `BIGINT`.
-   Convert to formatted rupees only at presentation boundaries.
-   Reject values that cannot be represented exactly in paise.
-   Never use floating-point arithmetic for monetary calculations.

## 2. Dashboard metrics

### Available balance

`Available balance = sum(bank asset balances) + sum(in-hand cash balances)`

Exclude investments, credit limits, and liabilities. Do not add UPI or
debit-card balances because these are payment instruments linked to bank
accounts.

### Net worth

`Net worth = bank assets + cash assets + investment assets + other recognized assets - liabilities`

Show available balance and net worth as separate metrics.

### Combined overview

Show authorized Personal, Duo, and Group summaries as separate labeled
sections. Do not add shared pooled balances to the user's personal
available balance or imply the user owns all group assets.

## 3. Core accounting events

-   Income: increase appropriate asset and recognize income.
-   Expense: recognize expense and reduce the funding asset or increase
    a liability.
-   Bank-to-cash transfer: reduce bank asset and increase cash asset; no
    income/expense.
-   Personal-to-shared contribution: reduce personal asset and increase
    shared pooled asset; classify as transfer/funding, not consumption
    expense.
-   Shared pooled expense: reduce shared pooled asset and recognize
    shared expense.
-   Credit-card purchase: recognize expense and increase credit-card
    liability.
-   Credit-card bill payment: reduce bank asset and reduce credit-card
    liability; do not recognize expense again.
-   Loan proceeds: increase cash/bank asset and increase loan liability.
-   Loan principal repayment: reduce cash/bank asset and loan liability.
-   Loan interest/fees: recognize expense and reduce cash/bank or
    increase payable.
-   Investment purchase: reduce cash/bank asset and increase investment
    asset.
-   Investment sale: reduce investment asset and increase cash/bank;
    recognize realized gain/loss as appropriate.
-   Refund: reverse or reduce original expense and restore funding
    source according to original payment.
-   Adjustment: require reason, authorization, and audit record.

## 4. Double-entry-inspired ledger

Every posted journal must balance: total debit paise equals total credit
paise. Define account normal balances and debit/credit semantics
consistently. Use a trusted database posting operation that validates
all lines and commits atomically. Do not expose arbitrary ledger-line
insertion to clients.

## 5. Expense splitting

-   Store the original expense once.
-   Store each participant's obligation/share separately.
-   Store payer separately from participants.
-   Split shares must sum exactly to the expense amount.
-   Equal split remainder: distribute leftover paise deterministically,
    e.g. by stable participant ordering, and disclose result.
-   Exact split: all shares supplied and sum must equal total.
-   Percentage split: validate total percentage and allocate rounding
    remainder deterministically.
-   Custom split: validate shares and sum.
-   Excluded participants receive no share.
-   Settlement reduces outstanding obligation; it does not create a new
    consumption expense.

## 6. Contributions and pooled accounts

-   Contribution is funding into a shared asset account.
-   Preserve who contributed, amount, date, and source when known.
-   Do not count pooled-account contribution as group income in
    spending/income analytics.
-   Spending from pooled funds is counted once as shared expense.
-   Member-level contribution reporting is distinct from member-level
    expense liability.

## 7. Rounding

All split arithmetic occurs in paise using integer arithmetic. Never
round via binary floating point. Any remainder allocation must be
deterministic, documented, and covered by tests.

## 8. Corrections and history

Posted entries are immutable. Correct mistakes with reversal and
replacement entries. Preserve original transaction reference and audit
trail. Draft records may be edited or discarded under policy.

## 9. Reconciliation

Account balance = opening balance + signed posted ledger effects.
Provide reconciliation support and explicit adjustment journals; never
silently overwrite computed balance.
