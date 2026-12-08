# 0006: Phase 5 expense splitting, member balances and settlements

- **Status:** Accepted (2026-12-08, with Q1–Q4 answered as recommended)
- **Date:** 2026-12-08
- **Area:** accounting, database, shared workspaces

## Context

Phase 5 (`docs/DEVELOPMENT_ROADMAP.md`) delivers:

- equal, exact, percentage and custom splits
- member balances
- partial and full settlements

The acceptance test is that split arithmetic and settlement invariants
pass. The binding rules are in:

- `CLAUDE.md` §2 and §4 (pooled accounts and splitting are both
  supported; integer paise; no second expense)
- `docs/PRD.md` §5.7: excluded participants, unequal shares,
  deterministic remainders, partial and full settlements, member
  balances and settlement history. The payer, the participants and the
  source account are recorded separately. "A split is an
  obligation/allocation, not a second payment."
- `docs/FINANCIAL_RULES.md` §5 and §7: the expense is stored once; shares
  sum exactly to the total; remainders are deterministic, disclosed and
  tested; a settlement is not a new consumption expense.
- `docs/DATABASE_SCHEMA.md` §5: `expense_splits`, `split_participants`
  and `settlements`.

Phase 4 gives us:

- shared workspaces whose asset accounts are pooled accounts
- `ledger_entries.member_id` for member attribution
- the linked-journal pattern: a Personal journal points at a shared
  record, and only its owner can create or reverse it (ADR 0005 Q2)
- reports that sum only `income` and `expense` lines
- content-free realtime notifications

Today a shared expense can only be paid from a pooled account. There is
no way to record "I paid for dinner for all of us" or to track who owes
whom.

## Decision

### 1. What a split is

A split says **who bears** a shared expense that **one member paid
personally**. The shared ledger records the expense once. The split
tables record how the cost is allocated. Allocation is not a payment, so
it never posts ledger lines (`PRD` §5.7).

Expenses paid from a pooled account are not split in Phase 5; the pool
bears them (_open question Q1_).

### 2. Recording a member-paid shared expense

New RPC **`record_split_expense`**. It takes:

- `workspace_id`, `amount`, `date`, `description`, `category_id`
- `payer_id`: the member who paid
- an optional `source_account_id` in the payer's Personal workspace
- `method` and `participants` (see §3)
- `idempotency_key`

It posts, in one transaction:

**In the shared workspace**, event `expense`:

| Side   | Target                                         |
| ------ | ---------------------------------------------- |
| Debit  | `expense`, with the category                   |
| Credit | new nominal `member_paid`, `member_id` = payer |

**In the payer's Personal workspace**, only when `source_account_id` is
given, event `expense_for_shared`:

| Side   | Target                           |
| ------ | -------------------------------- |
| Debit  | new nominal `shared_balance`     |
| Credit | source bank, cash or credit card |

It also writes one `expense_splits` row and one `split_participants` row
per participant.

- The shared expense appears in shared reports exactly once, because it
  is the only `expense` line.
- The Personal journal has no `expense` line. The payer's consumption
  is reported in the shared space, not twice. The Personal dashboard
  shows the money leaving the account, labelled "Paid for <space>".
- As with contributions, the link (`linked_journal_id`) is stored only on
  the Personal journal, so shared members never see a Personal record's
  identifier.
- **Who can record it:**
  - With a source account: only the payer, for themselves.
  - Without one: any active member for themselves. Owners and admins
    may also record one for another active member ("they paid cash").
- The payer need not be a participant (paying entirely for others).
- Participants must be active members when the split is recorded.

### 3. Split methods and remainder rules

All arithmetic is in integer paise. The database computes the shares;
the client never sends computed shares for `equal`, `percentage` or
`weights`.

Participants are put in a **stable order: ascending `user_id`**. That
order is independent of the UI and of names, so the same input always
gives the same result.

| Method       | Input per participant   | Rule                                                                                                 |
| ------------ | ----------------------- | ---------------------------------------------------------------------------------------------------- |
| `equal`      | none                    | Each gets `floor(total / n)`. The first `total mod n` participants in stable order get 1 paisa more. |
| `exact`      | share in paise, > 0     | Shares must sum to the total exactly; otherwise refused.                                             |
| `percentage` | basis points, 1–10 000  | Basis points must sum to 10 000. Largest-remainder method (below).                                   |
| `weights`    | integer weight, 1–1 000 | Largest-remainder method over the weights. This is the PRD's "custom weighted split".                |

**Largest-remainder method**, with `W` the sum of the inputs (10 000 for
percentages):

1. Each participant gets `floor(total × wᵢ / W)`.
2. The leftover paise (always fewer than the number of participants) go
   one each to the participants with the largest `(total × wᵢ) mod W`.
   Ties are broken by stable order.

Example: ₹100.00 split equally three ways gives 3 334, 3 333 and 3 333
paise. The UI says which participant got the extra paisa before you save,
which meets the disclosure rule.

- An excluded member simply isn't a participant, so they get no share.
- Each participant appears at most once. There are at least 1 and at
  most 50 participants.
- Every participant's share must be at least 1 paisa. If an input would
  give someone 0, the split is refused with a clear message.
- The allocation lives in one SQL function, `private.allocate_split`. A
  TypeScript copy (`src/lib/money/splits.ts`) shows the preview. Both
  are tested against the **same fixture file** of cases, plus
  property-based tests in TypeScript: the sum always equals the total,
  the result is deterministic, and any two shares differ by at most
  1 paisa for `equal`.

### 4. Member balances

A member's **net balance** in a space is:

- everything they paid for split expenses
- minus their shares of split expenses
- plus settlements they paid
- minus settlements they received

Positive means others owe them. Only `active` splits and `posted`
settlements count.

**Pairwise balances** say who owes whom. In each split, each participant
other than the payer owes the payer their share. Settlements reduce the
amount owed between the two people involved. Each pair is netted into one
figure, for example "Asha owes Ravi ₹450".

These are calculated, never stored, by two `SECURITY INVOKER` functions,
so RLS applies: `member_balances(workspace_id)` and
`pairwise_balances(workspace_id)`. There is no "simplify debts"
suggestion in Phase 5.

**Invariants** (tested):

- Net balances in a space always sum to zero.
- Pairwise balances always agree with net balances.
- Reversing a split expense or a settlement returns all balances to what
  they were before it.

### 5. Settlements

New RPC **`record_settlement`**. It takes `workspace_id`, `from_id`
(the member who pays), `to_id`, `amount`, `date`, an optional `note`,
an optional `personal_account_id` and an `idempotency_key`.

- A settlement records money that moved **between two members**,
  outside any pooled account. It posts **no shared ledger journal**,
  because no shared account changes. It is a row in `settlements`.
- **Partial and full:** the amount must be at least 1 paisa and at most
  what `from_id` currently owes `to_id`. Overpaying is refused, which
  stops accidental sign flips; record any extra as an expense instead.
- **Optional Personal side**, for the caller only:
  - If the caller is the payer and gives `personal_account_id`, their
    Personal workspace gets debit `shared_balance`, credit bank or
    cash.
  - If the caller is the payee, their Personal workspace gets debit bank
    or cash, credit `shared_balance`.
  - The counterparty's Personal ledger is never written, because the
    caller can't see it. The counterparty can add their own side later
    with `link_settlement_account(settlement_id, account_id)`.
  - Personal settlement journals have no `income` or `expense` lines, so
    a settlement is never income or expense (`FINANCIAL_RULES` §5).
  - The Personal journal links back through a new
    `journal_entries.linked_settlement_id`.
- **Who can record it:** either party, which covers both "I paid you"
  and "you paid me". Owners and admins may also record a settlement
  between two other members, with no Personal side. Confirmation is
  _open question Q3_.
- A settlement may involve a member who has since been removed, so
  people can still settle up after someone leaves. The caller must be
  active and the space must be open.

### 6. Corrections

Everything stays immutable; corrections are reversals.

- **Split expense:** `reverse_split_expense` posts the reversals of the
  shared journal (and of the payer's Personal journal, if there is one)
  and marks the split `void`, all in one transaction.
  - Who may reverse it follows ADR 0005 Q2. If it is linked to a
    Personal journal, only the payer may. Otherwise the recorder, an
    owner or an admin may.
  - `reverse_journal` refuses journals that have a split.
- **Settlement:** `reverse_settlement` sets the status to `reversed`
  with a reason, and reverses the caller's own linked Personal journal.
  Who may do this is part of Q3. A counterparty's linked Personal
  journal stays theirs to reverse.
- **Refunds on split expenses** are _open question Q4_.
- **Editing** is reversing and recording again. Splits can't be edited
  in place.

### 7. Schema

| Table                | Columns                                                                                                                                                                                                                       |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `expense_splits`     | `id`, `workspace_id`, `journal_id` (unique; same workspace), `payer_id`, `method`, `total_paise`, `status` (`active` / `void`), `voided_at`, `created_by`, `created_at`                                                       |
| `split_participants` | `split_id`, `workspace_id`, `member_id`, `share_paise` (> 0), `input_value` (basis points, weight or exact paise; null for equal), `position`; PK (`split_id`, `member_id`)                                                   |
| `settlements`        | `id`, `workspace_id`, `from_id`, `to_id` (different), `amount_paise` (> 0), `effective_date`, `note`, `status` (`posted` / `reversed`), `reason`, `reversed_at`, `reversed_by`, `created_by`, `idempotency_key`, `created_at` |

- RLS is enabled. Active members can `SELECT` their workspace's rows.
  There are no client write grants.
- Guard triggers make these tables append-only, except for the single
  status change to `void` or `reversed`.
- A check verifies that a split's shares sum to its total. It is a
  deferred constraint trigger, run at commit.
- **New enum values**, added in their own migration:
  - journal events `expense_for_shared` and `settlement`
  - nominals `member_paid` and `shared_balance`
  - `split_method` (`equal`, `exact`, `percentage`, `weights`)
- **Deviation from `DATABASE_SCHEMA` §5:**
  `split_participants.settled_paise` is not stored, because settlements
  apply to balances between people, not to individual splits (Q2).
- **Audit events:** `split.created`, `split.voided`,
  `settlement.created`, `settlement.reversed` and
  `settlement.account_linked`. Metadata holds ids and amounts only.
- **Realtime:** the existing content-free notification trigger is added
  to `expense_splits` and `settlements`.

### 8. Routes and UI

- **Shared "Add transaction"** gets "Paid by": a pooled account or a
  member. Choosing a member shows the split editor:
  - method tabs
  - participant checkboxes, with everyone selected by default
  - inputs for each method
  - a live preview of each share, with a note on where any extra paise
    went
- **`/spaces/[id]/balances`**:
  - your net balance
  - who owes whom
  - a "Settle up" form, pre-filled with the full amount but editable for
    partial payment
  - settlement history, with reverse actions
- **The shared dashboard** gains a "Balances" card and "Your share this
  month" (from `split_participants`), next to the existing contribution
  figures.
- **The transaction detail page** shows the split breakdown and the
  method.
- **Personal transactions** show "Paid for <space>" and "Settlement with
  <space>" labels.
- **Closing a space:** the warning now also lists non-zero member
  balances.

## Resolved questions

Approved on 2026-12-08: **Q1 (a)**, **Q2 (a)**, **Q3 (a)** and **Q4 (a)**.
The options as proposed are kept below for the record.

### Options as proposed

- **Q1. Can expenses paid from a pooled account be split?**
  - **Option (a), no (recommended for Phase 5).** The pool bears them.
    Contributions already show who funded the pool. This keeps "pooled
    accounts and splitting work independently" (`PRD` acceptance).
  - **Option (b), yes.** Each member's fair share of pool spending would
    count against their contributions. That needs a member-equity model
    for the pool, which is a bigger change better made in its own ADR.
- **Q2. What do settlements settle?**
  - **Option (a), balances between two people (recommended).** A
    settlement reduces what one member owes another across all splits.
    It works naturally when a split is reversed later. In a Duo it is
    simply "settle up". `settled_paise` is not stored, and the API path
    becomes `POST /api/workspaces/:id/settlements`.
  - **Option (b), one split at a time**, as `API_SPECIFICATION` and
    `DATABASE_SCHEMA` sketch it. Each settlement targets a single split
    and fills `settled_paise`. It is more bookkeeping for users, and
    reversing a part-settled split needs extra rules.
- **Q3. Does the other person have to confirm a settlement?**
  - **Option (a), no (recommended).** Either party records it and it
    counts at once. The other person sees it through realtime, with who
    recorded it. Only the recorder can reverse it; owners and admins can
    reverse the ones they recorded for others.
  - **Option (b), yes.** It counts only after the other party confirms.
    This guards against mistaken entries, but adds a pending state and
    more steps.
- **Q4. Refunds on a split expense.**
  - **Option (a), refuse them in Phase 5 (recommended).** Reverse the
    expense and record it again with the net amount.
  - **Option (b), allow them.** A refund would reduce each share in
    proportion, using the same largest-remainder rule, and would add a
    linked Personal refund journal.

## Implementation notes

- **Split expenses have their own page**, `/spaces/[id]/splits/new`,
  linked from the shared dashboard, transactions page and "Add
  transaction", instead of a "Paid by" choice inside the general form.
  The general form stays for pool-funded entries (Q1), and the split
  editor needs the space's member list, which Personal entry does not.
- **Settlement idempotency:** the Personal side uses the key
  `sl:<client key>` in the caller's Personal workspace.
  `reverse_settlement` is idempotent: repeating it after success is a
  no-op.
- **A counterparty's linked Personal side** stays theirs. After a
  settlement is reversed, they reverse their own side with the ordinary
  reversal in their Personal workspace (allowed for `settlement`
  journals).
- **Concurrency:** `record_settlement` locks the workspace row, so two
  settlements cannot both pass the amount-owed check.
- **Category** on a split expense is optional, like any expense.
- **Database inspection** (`npm run db:inspect`) counts leftover shared
  spaces only when a synthetic `@example.test` user owns them. E2E spaces
  named "E2E …" are kept as history on purpose.

## Alternatives considered

- **Posting allocations as ledger lines** (a member-receivable per
  participant). Rejected: allocation isn't a money movement. Balancing
  it needs a clearing account, and it risks either counting the expense
  twice or shrinking shared expense totals. The PRD says a split is an
  allocation, not a payment.
- **Counting the payer's share as Personal expense.** Rejected: the
  expense would be counted twice across workspaces, and the Personal
  ledger would need data the payer can't edit later. The shared
  dashboard shows "your share" instead.
- **Computing shares in the browser and sending them.** Rejected: the
  server must not trust computed amounts. The database computes them;
  the client only previews.
- **Ordering the remainder by display name or by the payer.** Rejected:
  names change, and a payer-first rule would be a hidden bias.
  `user_id` order is stable and neutral.
- **Automatic debt simplification for Groups.** Deferred; pairwise
  balances are exact and easier to audit.

## Consequences

**Positive:**

- Every expense is still recorded once. Reports need no change, because
  splits and settlements add no `income` or `expense` lines.
- All new writes are role-checked `SECURITY DEFINER` RPCs with audit
  entries. There are still no client write grants.
- Balances are derived, so they always agree with the records they come
  from.

**Negative:**

- Personal reports leave out your share of shared spending; you see it
  in each space instead. This is consistent with how contributions work.
- A member who is removed loses access to the space, so they can't see
  what they still owe. The removal warning will list their balance, and
  remaining members can still record settlements with them.
- Two allocation implementations (SQL and TypeScript) must stay in step.
  The shared fixture file guards this.
- E2E tests for settling between two people need the second dev user
  (`E2E_USER2_*`), as in Phase 4.
