# Security and Privacy Requirements

## 1. Threat model

Protect against unauthorized cross-user/workspace access, IDOR, forged
workspace IDs, invitation abuse, malicious CSV uploads, insecure file
access, leaked secrets, duplicate financial writes, and realtime data
leakage.

## 2. Authentication

-   Use Supabase Auth.
-   Require verified email for invitations and sensitive operations.
-   Use secure session handling and protected routes.
-   Rate-limit login, password recovery, invitations, and import
    endpoints.
-   Do not implement custom password storage.

## 3. Authorization

-   Workspace membership is the primary shared-data boundary.
-   Personal workspace access is owner-only.
-   Check role and membership server-side on every mutation.
-   Enforce RLS on every exposed table.
-   Use database functions for sensitive ledger writes.
-   Never trust browser-supplied user IDs or role claims without
    verifying the authenticated session and membership.
-   Admins cannot access Personal workspace data of members.

## 4. Invitations

-   Generate high-entropy cryptographically secure tokens.
-   Store token hashes, not raw tokens, where practical.
-   Single-use, expiring, revocable tokens.
-   Require authenticated acceptance.
-   Email invitation should be bound to the intended normalized email.
-   Link invitation must show workspace and role before acceptance.
-   Prevent privilege escalation by constraining assignable roles.

## 5. Secrets

-   Keep service-role keys server-only.
-   Use least-privilege credentials.
-   Commit only `.env.example` placeholders.
-   Rotate credentials if exposed.
-   Do not print secrets in logs or error responses.

## 6. Files and CSV

-   Validate file type, size, encoding, and row count.
-   Parse CSV as untrusted input.
-   Prevent formula injection in exported CSV by escaping dangerous
    leading characters.
-   Store receipts in private storage.
-   Authorize before issuing signed URLs.
-   Do not execute formulas, macros, or imported content.

## 7. Realtime

-   Scope subscriptions to authorized workspaces.
-   Do not broadcast private data through public channels.
-   Re-check authorization when loading refreshed records.
-   Treat event payloads as notifications, not trusted state.

## 8. Audit and privacy

-   Audit membership, role, financial posting/reversal, import, and
    account changes.
-   Minimize personal/financial details in logs.
-   Preserve transaction attribution without exposing private workspace
    data.
-   Provide secure export and account deletion workflows.
-   Document backup retention and deletion behavior.

## 9. Required security tests

-   User A cannot read User B Personal data.
-   Duo member cannot read unrelated Duo or Group workspace.
-   Removed member loses access.
-   Member cannot perform Owner/Admin operations.
-   Admin cannot read members' Personal workspaces.
-   Forged workspace/account IDs are rejected.
-   Invitation token cannot be reused after acceptance or revocation.
-   Unauthorized user cannot access receipt URL.
-   RLS protects tables even when API/UI checks are bypassed.
