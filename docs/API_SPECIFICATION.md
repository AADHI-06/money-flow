# API and Server Operation Specification

Use Next.js Route Handlers and/or Server Actions. The following is a
logical contract; exact routes and payload schemas are defined during
implementation.

## Authentication

-   Supabase Auth handles registration, login, email verification,
    password recovery, and session management.
-   Every protected operation derives user identity from the verified
    server session.

## Workspaces

-   `GET /api/workspaces` --- list authorized workspaces.
-   `POST /api/workspaces` --- create Duo or Group workspace.
-   `GET /api/workspaces/:id` --- workspace details for active member.
-   `PATCH /api/workspaces/:id` --- permitted workspace settings.
-   `POST /api/workspaces/:id/invitations` --- create email or link
    invitation.
-   `POST /api/invitations/:token/accept` --- authenticated acceptance.
-   `POST /api/invitations/:id/revoke` --- revoke invitation.
-   `PATCH /api/workspaces/:id/members/:userId` --- role change where
    authorized.
-   `DELETE /api/workspaces/:id/members/:userId` --- remove member where
    authorized.

## Accounts

-   `GET /api/workspaces/:id/accounts`
-   `POST /api/workspaces/:id/accounts`
-   `PATCH /api/accounts/:id`
-   `POST /api/accounts/:id/reconcile`

## Transactions

-   `GET /api/workspaces/:id/transactions`
-   `POST /api/workspaces/:id/transactions`
-   `GET /api/transactions/:id`
-   `PATCH /api/transactions/:id` --- only permitted draft/unposted
    edits or controlled correction flow.
-   `POST /api/transactions/:id/reverse`
-   `POST /api/transfers`
-   `POST /api/credit-card-payments`

## Shared finance

-   `POST /api/workspaces/:id/contributions`
-   `POST /api/workspaces/:id/expense-splits`
-   `POST /api/expense-splits/:id/settlements`
-   `GET /api/workspaces/:id/member-balances`

## Budgets and savings

-   CRUD operations scoped to workspace for budgets and savings goals.
-   Contribution operations must create appropriate ledger effects.

## Imports

-   `POST /api/workspaces/:id/imports` --- create upload/import batch.
-   `POST /api/imports/:id/preview` --- validate and preview mapped
    rows.
-   `POST /api/imports/:id/commit` --- commit explicitly approved valid
    rows.
-   `GET /api/imports/:id` --- batch status and row results.

## Analytics

-   `GET /api/workspaces/:id/analytics/summary`
-   `GET /api/workspaces/:id/analytics/cash-flow`
-   `GET /api/workspaces/:id/analytics/categories`
-   `GET /api/workspaces/:id/analytics/net-worth`

## API rules

-   Validate request and response shapes.
-   Derive actor identity from session; never trust a client-supplied
    actor ID.
-   Check workspace membership and role for every request.
-   Use idempotency keys for financial writes and import commit.
-   Return stable error codes and non-sensitive messages.
-   Paginate transaction/history endpoints.
-   Do not expose raw database errors, secrets, or other users' private
    data.
-   All monetary amounts crossing JSON boundaries should be integer
    paise or documented decimal-string rupee values; never ambiguous
    floating-point numbers.
