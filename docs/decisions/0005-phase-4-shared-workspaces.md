# 0005: Phase 4 Duo and Group workspaces, invitations, pooled accounts, realtime

- **Status:** Accepted (2026-12-08, with Q1–Q3 answered as recommended)
- **Date:** 2026-12-08
- **Area:** workspace access, database, accounting, auth

## Context

Phase 4 (`docs/DEVELOPMENT_ROADMAP.md`) delivers:

- creating Duo and Group workspaces
- email and link invitations
- role management
- pooled accounts and contributions
- near-real-time updates

The acceptance test is that role and workspace isolation tests pass. The
binding rules are in:

- `CLAUDE.md` §5 (workspace and access rules)
- `docs/PRD.md` §4, §5.2, §5.6 and §5.13
- `docs/SECURITY.md` §3, §4 and §7
- `docs/FINANCIAL_RULES.md` §6

Phases 1–3 give us these building blocks:

- membership rows, protected by triggers that enforce the Duo limit and
  owner consistency
- the `private.require_workspace_role` check, used by every write
- an immutable ledger with typed posting RPCs
- no client write grants on any table

Today, nothing can create a shared workspace, add a member or change a
role. The Phase 1 schema left those paths to Phase 4 on purpose.

## Decision

### 1. Creating, closing and leaving workspaces

All of these are trusted `SECURITY DEFINER` RPCs that write an audit entry.
No table gains a client write grant.

- **`create_shared_workspace(type, name, idempotency_key)`**
  - Type is `duo` or `group`.
  - The caller becomes owner. Any signed-in user with a confirmed email may
    create one.
  - A Duo is created with its owner alone and is shown as "waiting for a
    partner" until the second member joins. The existing trigger still
    caps active members at two.
- **`update_workspace(id, name)`**: owner or admin.
- **`transfer_ownership(id, new_owner_user_id)`**
  - Owner only. The new owner must be an active member.
  - The old owner becomes **admin**.
  - Membership rows and `workspaces.owner_id` change in one transaction.
    The deferred owner-consistency trigger checks the result at commit.
- **`close_workspace(id, reason)`**
  - Owner only; not allowed for Personal.
  - The workspace becomes read-only, because `require_workspace_role`
    already rejects closed workspaces.
  - Pending invitations are revoked. Members keep read access to the
    history.
  - _Open question Q3:_ what to do about non-zero balances.
- **`leave_workspace(id)`**
  - Any non-owner member may leave.
  - The owner must transfer ownership first.

### 2. Roles and member management

Server code uses the rules already in `src/lib/permissions/roles.ts`. The
database enforces the same rules again:

| Action                       | Owner                         | Admin                    | Member |
| ---------------------------- | ----------------------------- | ------------------------ | ------ |
| Invite                       | as admin or member            | as member only           | no     |
| Change role                  | admin ↔ member (not self)     | no effective change      | no     |
| Remove                       | admins and members (not self) | members only (not self)  | no     |
| Revoke or resend invitations | any                           | ones that grant `member` | no     |

- Nobody can grant `owner`. Ownership moves only through
  `transfer_ownership`.
- Nobody can act on their own role, and nobody can act on someone of equal
  or higher rank. This is the database-level guarantee against role
  escalation.
- RPCs: `change_member_role` and `remove_member`.
- Removal sets `status = 'removed'`. The row and every journal's
  `created_by` stay, so history keeps its attribution. A removed user can
  rejoin only through a new invitation, which creates a new membership row
  (Phase 1 forbids reactivating a removed row).

### 3. Member directory

`profiles` stays readable only by its owner. Co-members' names come from
`workspace_member_directory(workspace_id)`, a `SECURITY DEFINER` function:

- It returns `user_id`, `display_name`, `role`, `status` and `joined_at`
  for that workspace's memberships.
- Only active members can call it.
- It returns **no email addresses**. Owners and admins see invitee emails
  only on the invitations they manage.

### 4. Invitations

New table `invitations`, with RLS enabled. Owners and admins can `SELECT`
their own workspace's rows; nobody has write grants. Columns:

- `workspace_id`
- `email`: normalised as lower-cased and trimmed; NULL for a link
  invitation
- `role`: `admin` or `member`
- `token_hash`: bytea, unique
- `expires_at`
- `created_by`
- `accepted_at` / `accepted_by`, `declined_at` and `revoked_at`

**Token rules:**

- Each token has 244 bits of randomness, built from two
  `gen_random_uuid()` values (122 random bits each, from PostgreSQL's
  cryptographic random generator). This needs no extension, so it works
  the same in PGlite and on Supabase.
- The token is returned to the inviter exactly once.
- Only `sha256(token)` is stored, so the raw token never touches the
  database.
- Tokens are single-use and expire after **7 days**.

**RPCs:**

- **`create_invitation(workspace_id, email | null, role)`**
  - Owner or admin, with the role limits from §2.
  - Refused for Personal and for closed workspaces.
  - For a Duo, active members plus pending invitations must stay at two
    or fewer.
  - An email that already has a pending invitation to the same workspace
    is refused. Use resend instead.
- **`resend_invitation(id)`**
  - Revokes the old row and creates a new one with a fresh token and
    expiry.
  - The old link stops working immediately.
- **`revoke_invitation(id)`**
- **`preview_invitation(token)`**
  - Any signed-in user.
  - Returns the workspace name and type, the role and the inviter's
    display name. A link invitation must show these before acceptance
    (`SECURITY.md` §4).
  - Returns nothing for an invalid, expired, used or revoked token, with
    no indication of which.
- **`accept_invitation(token)`** requires a signed-in user whose email is
  confirmed (`auth.users.email_confirmed_at`), and:
  - if the invitation is bound to an email, a matching email
  - an active workspace
  - that the user is not already a member
  - the Duo limit
  - Acceptance locks the invitation row, so two simultaneous acceptances
    cannot both succeed.
- **`decline_invitation(token)`**.

**Rate limiting:**

- Creating invitations is limited per actor.
- Previewing and accepting are limited per user and per client IP.
- Both reuse `consume_rate_limit` from the server.

**Audit events:** `invitation.created`, `.revoked`, `.resent`, `.accepted`
and `.declined`, plus `membership.created`, `.role_changed` and `.removed`,
and `workspace.created`, `.updated`, `.ownership_transferred` and
`.closed`. Metadata never includes the token or the token hash.

**Delivery** is _open question Q1_. The acceptance page is
`/invite/[token]`. Signed-out visitors are sent to sign in or sign up, then
returned to it through the existing safe `next` redirect.

### 5. Pooled accounts

There is no new account type. Any asset account (`bank`, `cash`,
`other_asset`) that lives in a Duo or Group workspace **is** a pooled
account, owned by that workspace (`PRD` §5.4). This avoids duplicate
account records (`DATABASE_SCHEMA` §5).

Creating one still requires owner or admin, through `create_account`.
Spending from it uses the existing `record_expense`. That records the
spending once, as a shared expense in the shared workspace, and never in
anyone's Personal reports.

### 6. Contributions: the accounting model

`FINANCIAL_RULES` §6 and `PRD` §5.6 say a contribution is **funding, not
income or expense**, keeps contributor attribution, and can come from a
member's personal account as "linked source and destination ledger
effects".

1. **Member attribution on ledger lines.**
   - New nullable column `ledger_entries.member_id`.
   - It is set only by trusted functions, and must name a user who is an
     active member of the line's workspace when the line is posted.
   - Phase 5 splits and settlements reuse it.
2. **New nominal targets:** `member_contribution` and
   `contribution_to_shared`. They are added with
   `ALTER TYPE … ADD VALUE`, in their own migration, because a new enum
   value can't be used in the transaction that adds it.
3. **`record_contribution`** takes `workspace_id`, `pooled_account_id`,
   `amount`, `date`, `description`, an optional `source_account_id`, an
   optional `contributor_id` and an `idempotency_key`. It posts:

   **In the shared workspace**, event `contribution`:

   | Side   | Target                                                |
   | ------ | ----------------------------------------------------- |
   | Debit  | pooled account                                        |
   | Credit | `member_contribution`, with `member_id` = contributor |

   **In the contributor's Personal workspace**, only when
   `source_account_id` is given, event `contribution`:

   | Side   | Target                      |
   | ------ | --------------------------- |
   | Debit  | `contribution_to_shared`    |
   | Credit | source bank or cash account |
   - Both journals are posted in one database transaction, and both are
     idempotent on derived keys.
   - The Personal journal stores `linked_journal_id` pointing at the shared
     journal. The link is stored only on the Personal side, so shared
     members never see the identifier of a Personal record.
   - Reports sum only `income` and `expense` lines. Contributions
     therefore never appear as income in the shared workspace or as
     expense in the Personal one; that follows from how reports are
     built.
   - The Personal dashboard shows the money leaving the bank account, so
     available balance is correct. It is labelled "Contributed to
     <space>".

4. **Who can record a contribution.**
   - **With a source account:** only the account's owner, for themselves.
     The caller must own the Personal workspace that holds the source
     account. Nobody can debit another person's Personal account.
   - **Without a source account** (cash handed over, or money from
     outside the app): any active member for themselves. An owner or
     admin may also record one on behalf of another active member, which
     covers "they gave me cash".
5. **Reversal.**
   - A linked contribution is reversed **as a pair** by a new
     `reverse_contribution` RPC. It posts both reversals atomically, and
     the plain `reverse_journal` refuses linked journals.
   - Who may reverse it is _open question Q2_.
6. **Member contribution totals.** `contributions_by_member(workspace_id,
from, to)` is a `SECURITY INVOKER` function, so RLS applies. It reports
   contributions per member separately from spending, as
   `FINANCIAL_RULES` §6 requires.
7. **Not in Phase 4:**
   - withdrawals or payouts from a pool back to a member
   - expense splitting, which is Phase 5

   For now, a correction is a reversal.

### 7. Realtime

**Mechanism:**

- Supabase Realtime **private Broadcast** channels named
  `workspace:<uuid>`. They are created only for Duo and Group workspaces.
- A policy on `realtime.messages` allows `SELECT` (receive) to
  `authenticated` users only where the topic matches a workspace and
  `private.is_active_member(workspace_id)` is true.
- Clients cannot send on these channels: there is no `INSERT` policy.

**Events:**

- `AFTER` triggers on `journal_entries`, `accounts`,
  `payment_instruments`, `workspace_members`, `invitations` and
  `workspaces` call `realtime.send`.
- The payload is only `{ "entity": "<table>", "op": "<insert|update>" }`.
  It carries **no amounts, names, descriptions or ids**.
- Trigger failures are caught and logged, so a realtime outage can never
  roll back a financial write.

**Client:**

- A small client component subscribes while a shared-workspace page is
  open.
- On any event, it calls `router.refresh()`, debounced to about 500 ms.
  That re-runs the server queries under the user's own session and RLS.
- On reconnect, it refreshes once to catch events it missed (`PRD` §5.13).
- A removed member's next subscription attempt is refused by the policy.
  Their next refresh shows the 404 page.

The exact names of the Realtime helper functions (`realtime.send`,
`realtime.topic()`) will be checked against the installed Supabase
version before the migration is written. PGlite tests run against a stub
`realtime` schema in the shim, so the policy and trigger logic is still
tested locally.

### 8. Routes and UI

- **`/duo` and `/group`** list the user's spaces of that type and offer
  "Create".
- **`/spaces/[workspaceId]`** is the shared dashboard. It shows:
  - pooled available balance
  - net worth of the space
  - this month's shared income and expenses
  - contributions by member
  - recent activity
- **`/spaces/[workspaceId]/…`** holds the accounts, transactions,
  contributions, members and settings pages.
  - The transaction and account screens are generalised from the
    Personal-only loader to a loader that checks membership and takes the
    workspace id.
  - `/accounts` and `/transactions` stay as the Personal routes.
- **The workspace switcher** replaces the disabled indicator. It lists
  only spaces the user is an active member of.
- **`/overview`** shows the combined overview. Personal, Duo and Group
  totals are shown as **separate** cards, never summed into one
  available-balance figure (`PRD` §5.3).
- **`/invite/[token]`** is the invitation preview with Accept and
  Decline.

The current `/personal` dashboard and Personal flows are unchanged.

## Resolved questions

Approved on 2026-12-08:

- **Q1: (a).** Inviters copy the link and share it themselves. Email
  invitations are bound to the address.
- **Q2: (a).** Only the contributor can reverse a contribution that came
  from their Personal account.
- **Q3: (a).** A workspace can be closed with non-zero balances. It becomes
  read-only, and the UI warns first.

The original options are kept below for the record.

### Options as proposed

- **Q1. How invitation emails are delivered.** Supabase Auth only sends
  its own auth emails; it cannot send an arbitrary invitation email to an
  existing user.
  - **Option (a), copy link (recommended for Phase 4).** The inviter
    copies the link from the members page and sends it themselves. Email
    invitations are still _bound_ to the address, so only that person can
    accept. This needs no new dependency or secret.
  - **Option (b), real emails.** Add a server-only mailer that calls a
    transactional email provider's HTTP API. Resend is one example; it
    would use `fetch` and need no SDK. This needs a new secret,
    `EMAIL_API_KEY`, and a verified sender domain.
- **Q2. Who may reverse a linked (personal → pool) contribution.**
  - **Option (a), the contributor only (recommended).** Owners and admins
    may reverse only contributions that have no personal source. Neither
    side of the ledger can then be changed by someone who can't see the
    other side.
  - **Option (b), owners and admins too.** Their reversal would also post
    a reversal into the contributor's Personal ledger. That is a write
    into a workspace they can't read.
- **Q3. Closing a workspace with non-zero balances.**
  - **Option (a), allow it (recommended).** The workspace becomes
    read-only with balances frozen and visible, and the UI warns and
    lists them.
  - **Option (b), refuse it** until every account is at zero and
    archived.

## Alternatives considered

- **Postgres Changes (row replication) for realtime.** It is simpler to
  wire up, but it pushes whole rows (amounts and descriptions) to clients,
  and its RLS evaluation runs per subscriber per change. Broadcast with
  payloads that carry no content matches "notifications, not trusted
  state" (`SECURITY` §7) and leaks nothing if a policy is ever wrong.
- **Generating invitation tokens in Node and storing their hash.** It
  works, but generating the token inside the RPC keeps token creation, the
  role checks and the audit entry in one atomic, trusted place.
- **A separate `pooled_accounts` table or account flag.** Rejected: the
  workspace already defines ownership, and the schema docs advise against
  duplicating account records.
- **Treating contributions as income (shared) and expense (personal).**
  Rejected by `FINANCIAL_RULES` §6 and `CLAUDE.md` §4.
- **One cross-workspace journal for a contribution.** Rejected: every
  journal and line is scoped to a single workspace by composite foreign
  keys, which is the main isolation guarantee. Two linked journals keep
  that guarantee.
- **Copying the Personal account name into the shared journal.** Rejected:
  it would leak Personal data into the shared space.

## Consequences

**Positive:**

- Every new write path is a role-checked definer RPC with audit, so
  there are still no client write grants anywhere.
- Contribution accounting stays balanced inside each workspace.
  Available balance and the reports stay correct without special cases.
- Realtime cannot leak financial data, even if a payload were seen.

**Negative:**

- Adding columns to `ledger_entries` and `journal_entries` means updating
  `guard_journal_update`, the immutability guard, so it covers
  `linked_journal_id`.
- The PGlite shim needs a small `realtime` stub.
- Signed-in E2E for invitations needs a **second confirmed dev test
  user** (`E2E_USER2_EMAIL` / `E2E_USER2_PASSWORD`).
- The `transactions` view and the reports gain workspace-generic callers.
  Their performance stays at personal scale for now (ADR 0004).

**Implementation notes (2026-12-08):**

- The app uses one `WorkspaceScope` (`src/modules/workspaces/scope.ts`).
  Personal screens stay at their top-level routes and shared ones live
  under `/spaces/<id>/…`. The same screen components render both, and
  every server action re-checks membership from a `workspaceId` form
  field.
- Hosted `realtime.send` adds the message's own `id` to object payloads.
  It identifies the broadcast, not a record, so the payload still carries
  no financial data.
- Hosted Realtime needs its daily partitions. See `supabase/README.md`.
- Signing up from an invitation keeps the link through email
  confirmation (`next`).

## Migration plan

All migrations are additive. None rewrites or deletes data.

1. `…_shared_enums.sql`: adds the enum values `contribution`,
   `member_contribution` and `contribution_to_shared`, in their own
   transaction.
2. `…_shared_workspaces.sql`:
   - workspace, member and invitation RPCs
   - the `invitations` table, its RLS and grants
   - the member directory
   - audit events
3. `…_contributions.sql`:
   - `ledger_entries.member_id` and `journal_entries.linked_journal_id`
     (nullable)
   - updated guards
   - `record_contribution`, `reverse_contribution` and
     `contributions_by_member`
4. `…_realtime.sql`: the `realtime.messages` policy and the notification
   triggers.

Each migration gets its own PGlite tests first. Those tests include
mutation probes: weaken a check and confirm that a test fails. Every
migration is then shown to you as a dry run, and is **applied to the dev
project only after your confirmation**. After applying, run
`db:types`, `db:inspect` and `test:db:remote`.

**Rollback:**

- Before any data depends on the new objects, a follow-up migration can
  drop the new functions, triggers and table.
- Enum values cannot be removed, but unused values are harmless.
- The nullable columns can stay.
