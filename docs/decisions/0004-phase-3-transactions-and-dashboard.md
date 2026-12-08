# 0004: Phase 3 categories, refunds, transaction listing, and dashboard

- **Status:** Accepted (2026-12-08, with Phase 3 approval)
- **Date:** 2026-11-25
- **Area:** database, accounting

## Context

Phase 3 delivers manual transactions, categories, search and filtering, and
the Personal dashboard with charts (`docs/DEVELOPMENT_ROADMAP.md`). It builds
on the ledger from ADR 0003, and `docs/FINANCIAL_RULES.md` §3 (refunds) and
`docs/DATABASE_SCHEMA.md` §4 apply.

## Decision

1. **Categories.**
   - Built-in system categories have `workspace_id IS NULL` and a stable
     `slug`. They are readable by every signed-in user, and no one can change
     them.
   - Workspaces add custom categories through `create_category` and
     `archive_category` (owners and admins).
   - Subcategories go one level deep, with the same kind and scope as their
     parent.
   - Archived categories keep their history but can't be used for new
     entries, except in reversals.
2. **Categories live on ledger lines** (`ledger_entries.category_id`), and
   only on `income` and `expense` lines. A trigger enforces that the
   category's kind matches the line and that its scope is system or the
   line's own workspace. Reports read categories from the ledger.
3. **Refunds** are a separate event (`refund`, linked by `refund_of`). A
   refund:
   - debits the original funding account: money comes back, or the card's
     liability goes down
   - credits the original expense category
   - can never exceed the original expense minus active refunds; the original
     is locked, so concurrent refunds can't exceed it
   - is allowed only for posted expenses and card purchases

   An expense with active refunds can't be reversed until those refunds are.

4. **`transactions` is a view, not a table.** It has one row per journal,
   carrying the total (sum of debits, as text), the accounts involved, and the
   first category. Nothing is copied, so search, filter and pagination can
   never drift from the ledger. It runs with `security_invoker`, so the
   caller's RLS applies.
5. **Reports come from the ledger.**
   - `cash_flow_by_month` and `totals_by_category` are `SECURITY INVOKER`
     functions, so RLS applies and other workspaces simply return nothing.
   - They sum only `income` and `expense` lines. That excludes transfers,
     card bill payments, loan principal, investment principal and opening
     balances by construction, and lets refunds and reversals net out.
   - Loan interest and fees, and investment fees, are expenses.
6. **Dashboard.**
   - Available balance and net worth are shown separately, as before.
   - This month's income, expenses (net of refunds) and net cash flow.
   - A 6-month income and expense chart (Recharts). It plots integer paise,
     with labels formatted from `bigint`, and always has a data table
     alternative.
   - Spending by category, using integer percentages computed with `bigint`.
   - Recent transactions.
7. **UI conventions.**
   - Amounts always carry an explicit sign and a screen-reader label, never
     just colour.
   - Reversal needs a second step and a reason.
   - Refund and reversal results are confirmed on the page after a redirect,
     because the form that triggered them may disappear once the transaction
     changes state.
   - Mobile gets a quick-add button in the bottom navigation.
8. **Cache Components.** Navigation links read the pathname behind Suspense,
   because routes with request-time params (`/transactions/[id]`) can't
   resolve it while prerendering.

## Alternatives considered

- **A physical `transactions` table next to journals.** Rejected: it
  duplicates financial data and needs sync logic. Phase 4+ can add a
  projection if performance requires one.
- **Categories on `journal_entries`.** Rejected: a journal can have several
  income or expense lines (for example, loan interest plus fees), and reports
  need the category per line.
- **Treating refunds as negative expenses.** Rejected: the ledger takes only
  positive amounts, and refunds must stay linked and capped.

## Consequences

- Phase 3 categorizes income and expense entries only. Loan interest and
  investment fees post as uncategorized expense.
- The view computes totals per row. That's fine at personal scale; revisit
  with indexes or a projection if lists grow large.
- `/transactions` uses Postgres `ILIKE` search, with wildcards escaped. Full
  text search is out of scope.

## Migration plan

- `20261126090000_refund_event_type.sql`: adds the enum value, in its own
  transaction.
- `20261126090100_categories_refunds_reporting.sql`.

Both were applied to the dev project with `npm run db:push -- --yes`, after
your confirmation, followed by `npm run db:types`. Existing ledger rows get
`category_id = NULL`, which reports show as uncategorized.
