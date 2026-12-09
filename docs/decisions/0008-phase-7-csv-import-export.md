# 0008: Phase 7 CSV import and export

- **Status:** Accepted (2026-12-09, with Q1–Q6 answered as recommended)
- **Date:** 2026-12-09
- **Area:** accounting, database, security, UI

## Context

Phase 7 (`docs/DEVELOPMENT_ROADMAP.md`) delivers CSV upload, mapping,
preview, validation, duplicate review, commit and export. The acceptance
test is that malformed and duplicate data are handled safely. The binding
rules are in:

- `docs/PRD.md` §5.12: map columns, preview normalised rows, validate dates,
  amounts, categories and accounts, detect likely duplicates, review before
  commit, show accepted / skipped / rejected counts with reasons per row,
  import in a controlled batch with no partial silent imports, and never
  post anything without explicit confirmation.
- `docs/PRD.md` §5.10: CSV export.
- `docs/SECURITY.md` §2 and §6: rate-limit imports; validate file type, size,
  encoding and row count; parse CSV as untrusted input; escape formula
  characters in exports; never execute imported content.
- `docs/DATABASE_SCHEMA.md` §8: `import_batches` and `import_rows`.
- `docs/API_SPECIFICATION.md`: create, preview, commit and status of an
  import; an idempotency key on commit.
- `CLAUDE.md` §7: "Papa Parse or equivalent" for parsing.

What earlier phases give us:

- Every posting goes through an atomic, idempotent RPC: `record_income`,
  `record_expense`, `record_transfer` and the others.
- Categories are system-wide or per workspace, and a refund or reversal
  never deletes history.
- `consume_rate_limit` already backs auth and invitation limits.

## Decision

### 1. The flow

The import is a wizard with four steps:

1. **Upload.**
   - The user picks the account the statement belongs to and a `.csv` file.
   - Limits: at most 1 MB and 2,000 data rows, UTF-8 (a BOM is accepted).
     Files are checked by size and content, not just by name.
   - The server parses the file (_Q1_, _Q2_), keeps only the normalised
     rows, and discards the file itself. Nothing is stored in Storage.
2. **Map columns.**
   - The user maps columns to the fields below and chooses a date format;
     dates are never guessed.
   - Amounts can come from **one signed column** (negative = money out) or
     from **separate debit and credit columns**.
   - The mapping is remembered per account for next time.
3. **Review.** One row per line of the file, each with:
   - its status: **Ready**, **Possible duplicate**, **Invalid** (with the
     reason) or **Skipped**
   - its kind (_Q3_) and category, which can be changed
   - an include box; invalid rows can't be included.
4. **Commit.**
   - "Import N transactions" posts every included row **in one database
     transaction** (_Q5_). If any row fails, nothing is posted.
   - The summary shows how many rows were imported, skipped and rejected,
     with the reasons.

| Field       | Required | Notes                                                                                                                                                                      |
| ----------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date        | yes      | `DD/MM/YYYY` (default), `DD-MM-YYYY`, `YYYY-MM-DD`, `MM/DD/YYYY` or `DD MMM YYYY`. At most 366 days ahead.                                                                 |
| Amount      | yes      | Indian or plain grouping (`1,23,456.78`), `-`, `(…)`, a trailing `Dr`/`Cr`, and an optional `₹`. At most 2 decimals.                                                       |
| Description | no       | Trimmed and cut to 200 characters.                                                                                                                                         |
| Category    | no       | Matched by name, case-insensitive, to an active category of the right kind. No match leaves the row uncategorised, with a note. Categories are never created by an import. |

### 2. What a row becomes

- **Kinds** (_Q3_): money out defaults to **Expense**, money in to **Income**.
  The user can change a row to **Transfer** (to or from another of the
  workspace's accounts) or to **Skip**. A transfer posts through
  `record_transfer`, so credit-card bill payments and moves to savings are
  never counted as spending.
- **Card accounts:** for a credit-card statement, money out is a card
  purchase and money in defaults to **Skip**. Card bill payments should be
  imported from the bank side.
- **Posting:** each included row goes through the existing posting function,
  so every ledger rule and check applies unchanged. Each row's idempotency
  key is `import:<batch>:<row>`.
- **Payment methods:** imported rows have no payment instrument.

### 3. Duplicates

A row is a **possible duplicate** (_Q4_) when:

- a posted journal already exists in the same account with the same date
  and the same amount in the same direction, or
- an earlier row in the same file matches it the same way.

Possible duplicates start **unticked**, and each one shows the transaction
it matches. The user can still include it, for example two identical
payments on one day.

The file also gets a fingerprint: a SHA-256 hash of the normalised rows. If
the same account has already had a committed import with the same
fingerprint, step 3 warns "This file looks like one you imported on …".

### 4. Data model

| Table                     | Columns                                                                                                                                                                                                                                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import_batches`          | `id`, `workspace_id`, `account_id`, `file_name` (sanitised, at most 120 characters), `fingerprint`, `mapping` (jsonb: columns and date format), `status` (`draft` / `committed` / `cancelled`), `row_count`, `imported_count`, `skipped_count`, `rejected_count`, `created_by`, `committed_at`, timestamps |
| `import_rows`             | `batch_id`, `workspace_id`, `row_no`, `effective_date`, `amount_paise` (signed), `description`, `kind`, `category_id`, `counter_account_id`, `status` (`ready` / `duplicate` / `invalid`), `include`, `errors` (text[]), `duplicate_of` (journal), `journal_id` (after commit)                             |
| `account_import_mappings` | `account_id`, `workspace_id`, `mapping`; one per account, overwritten by the latest import                                                                                                                                                                                                                 |

- **Writes:** only through RPCs:
  - `create_import(…, rows jsonb)` stores the normalised rows. The server
    parses and validates them and the database validates them again, so
    the browser's parse is never trusted.
  - `update_import_rows` changes kind, category, counter account and the
    include box.
  - `commit_import` and `cancel_import`.
- **Clean-up:** draft batches older than 7 days are deleted, rows included,
  when the user next opens the imports page. Committed batches and their
  rows are kept as the audit trail of where each journal came from.
- **RLS:** active members of the workspace can read. There are no client
  write grants.
- **Audit:** `import.created`, `import.committed` (with counts),
  `import.cancelled` and `import.reversed`.
- **Realtime:** `import_batches` gets the content-free notification
  trigger.

### 5. Who may import

- **Personal:** the owner.
- **Shared spaces:** owners and admins, because an import is a bulk write.
  This matches who manages budgets and goals (ADR 0007 Q5).
- **Rate limits:** a new rule, `import_create:user`, allows 20 imports an
  hour, and commits are limited by batch status.

### 6. Undoing an import

`reverse_import(batch, reason)` reverses every still-posted journal of a
committed batch in one transaction, through `post_reversal` (_Q6_). Its
checks are the same as `reverse_journal`'s, applied to each row:

- refunds of an imported row must be reversed first
- a goal deposit that has since been withdrawn blocks the reversal.

Single imported transactions stay reversible one at a time as usual.

### 7. Export

- **Where:** `GET /api/workspaces/[id]/export/transactions.csv?from=&to=`, a
  route handler that streams the file. It is also a button on the
  Transactions page.
- **Columns:** date, type, description, account, other account, category,
  amount (rupees, 2 decimals, negative = money out), status (posted or
  reversed) and transaction id. Each journal is one line, from the
  workspace's point of view.
- **Formula injection:** any cell starting with `=`, `+`, `-`, `@`, a tab or
  a carriage return is prefixed with `'`. This covers cells taken from
  descriptions and names. Amounts are written by the app, never with a
  leading `+`.
- **Who:** every active member can export, because they can already see
  the workspace's ledger. A shared export never includes anyone's Personal
  side.
- **Size:** at most 10,000 rows per file. The page asks for a shorter
  range if a file would be larger.
- **Audit:** `export.transactions` (with the row count and the range).

## Resolved questions

Approved on 2026-12-09: **Q1 (a)**, **Q2 (a)** (installing Papa Parse
included), **Q3 (a)**, **Q4 (a)**, **Q5 (a)** and **Q6 (a)**. The options as
proposed are kept below for the record.

### Options as proposed

- **Q1. Where the file is parsed.**
  - **Option (a), on the server (recommended).** A server action receives
    the file, enforces the limits, parses it and returns the header and the
    first rows for mapping. The browser's parse is never trusted.
  - **Option (b), in the browser.** The browser sends only the mapped rows.
    It is less work for the server, but the server must still validate
    every value.
- **Q2. The parser.**
  - **Option (a), Papa Parse (recommended).** `CLAUDE.md` names it, and it
    handles quoting, embedded newlines and delimiter detection. It is a new
    runtime dependency, so installing it needs your OK.
  - **Option (b), a small in-house RFC 4180 parser.** No dependency, but more
    edge cases to own.
- **Q3. What a row can become.**
  - **Option (a), expense, income, transfer or skip (recommended).** Card
    bill payments and moves to savings in a bank statement are then
    recorded correctly.
  - **Option (b), expense and income only.** Transfers would have to be
    skipped and entered by hand.
- **Q4. Duplicate matching.**
  - **Option (a), the same account, date, amount and direction
    (recommended).** Matches start unticked, plus the file fingerprint
    warning.
  - **Option (b), also match ±2 days.** It catches bank posting delays but
    flags more false matches.
- **Q5. Commit.**
  - **Option (a), all or nothing (recommended).** One database transaction
    for all included rows. Any failure posts nothing and shows which row
    failed.
  - **Option (b), best effort.** Post what succeeds and report the rest. The
    PRD warns against partial silent imports.
- **Q6. Undoing a whole import.**
  - **Option (a), yes, `reverse_import` (recommended).** One step reverses
    every journal of the batch.
  - **Option (b), no.** Reverse imported rows one at a time.

## Implementation notes

Details settled while writing the migration
(`20261209120000_csv_imports.sql`), within the approved design:

- A transfer to a credit card (from the bank side), and money coming into a
  card account marked as a transfer, post through `pay_credit_card`, so a
  card bill payment is never a second expense.
- Batches have a fourth status, `reversed`, set by `reverse_import`.
- Stale drafts and cancelled batches are purged by `purge_stale_imports`
  7 days after they were created. Cancelling deletes a draft's rows at once.
- A NUL character can't be stored in JSON in PostgreSQL, so the server
  strips control characters from text before sending rows.

- The export's amount is signed by the journal's income and expense lines
  (money out negative; a refund or an expense reversal positive). Journals
  with neither, such as transfers and card payments, show their total as a
  positive amount, and the Type column says what they are. "From account" is
  the account credited and "To account" the account debited.
- The audit table has no client write grant, so the export's
  `export.transactions` audit row is written by the server with the service
  role, after the caller's membership is checked. It holds only the row count
  and the date range.
- The column mapping is stored with the header names it was made for, and
  reused next time only when a file's headers are the same.

## Alternatives considered

- **Storing the raw file in Storage.** Rejected: it keeps a copy of a full
  bank statement that the app doesn't need. The normalised rows are enough
  for review and audit.
- **Guessing date formats.** Rejected: `03/04/2026` is ambiguous, so the user
  chooses.
- **Creating categories from the file.** Rejected: a typo would create junk
  categories. Unmatched rows stay uncategorised and can be set in review.
- **A separate `imported` event type.** Rejected: imported rows are ordinary
  income, expenses and transfers. Where a journal came from lives in
  `import_rows.journal_id`.
- **Excel (`.xlsx`) import.** Out of scope. Users can save as CSV.

## Consequences

**Positive:**

- Imports reuse the posting functions, so every ledger rule holds for
  imported data.
- Nothing is posted without review, and a failed commit posts nothing.
- Exports are safe to open in spreadsheet apps.

**Negative:**

- Draft rows (descriptions and amounts) sit in the database for up to 7
  days.
- Duplicate detection is a heuristic. Same-day identical payments need a
  manual tick, and a bank posting delay of a day isn't matched under
  Q4 (a).
- With Q2 (a), a new runtime dependency to keep updated.
