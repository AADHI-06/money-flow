# Architecture Decision Summary

These are the currently approved baseline decisions. Material changes
require a new ADR.

1.  Modular monolith, not microservices.
2.  Next.js App Router + TypeScript.
3.  Supabase PostgreSQL/Auth/Realtime/Storage.
4.  Supabase typed client and SQL migrations; Prisma excluded initially.
5.  INR only; integer paise for monetary persistence.
6.  Personal, Duo, Group workspace model.
7.  Owner, Admin, Member roles.
8.  Email and secure invitation-link flows.
9.  Pooled shared accounts and expense splitting are separate workflows.
10. Available balance = bank + in-hand cash.
11. Net worth = bank + cash + investments + other assets − liabilities.
12. UPI and debit cards are payment instruments linked to bank accounts.
13. Personal/shared dashboards remain separate, with combined overview.
14. CSV upload with user-controlled column mapping and preview.
15. Manual investment tracking.
16. Near-real-time shared workspace updates.
17. No AI features.
18. Bills/subscriptions are later phase.
19. Minimalist premium responsive design, light/dark themes.
