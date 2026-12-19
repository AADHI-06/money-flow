# Architecture Decision Records

Material changes to the database, accounting semantics, authentication,
workspace access, or deployment require an ADR here before implementation
(see `docs/ARCHITECTURE.md` §9 and `CLAUDE.md` §8). The approved baseline is
summarised in `docs/DECISIONS.md`.

## Process

1. Copy `0000-template.md` to `NNNN-short-title.md` (next free number).
2. Set status to **Proposed** and fill in every section.
3. Wait for explicit approval before implementing. Then set status to
   **Accepted**, with the date.
4. Never edit an accepted ADR's decision. Supersede it with a new ADR and
   mark the old one **Superseded by NNNN**.

## Index

| ADR                                                | Title                                                 | Status                            |
| -------------------------------------------------- | ----------------------------------------------------- | --------------------------------- |
| [0001](0001-phase-0-tooling-baseline.md)           | Phase 0 tooling baseline                              | Accepted                          |
| [0002](0002-phase-1-identity-and-security.md)      | Phase 1 identity, access model, security testing      | Accepted                          |
| [0003](0003-phase-2-accounts-and-ledger.md)        | Phase 2 accounts, payment instruments, ledger         | Accepted                          |
| [0004](0004-phase-3-transactions-and-dashboard.md) | Phase 3 categories, refunds, transactions, dashboard  | Accepted                          |
| [0005](0005-phase-4-shared-workspaces.md)          | Phase 4 shared workspaces, invitations, contributions | Accepted                          |
| [0006](0006-phase-5-splits-and-settlements.md)     | Phase 5 splits, member balances, settlements          | Accepted                          |
| [0007](0007-phase-6-budgets-and-savings.md)        | Phase 6 budgets, savings goals                        | Accepted                          |
| [0008](0008-phase-7-csv-import-export.md)          | Phase 7 CSV import and export                         | Accepted                          |
| [0009](0009-phase-8-analytics-and-investments.md)  | Phase 8 analytics and manual investments              | Accepted                          |
| [0010](0010-phase-10-production-readiness.md)      | Phase 10 production readiness                         | Accepted; partly replaced by 0011 |
| [0011](0011-free-tier-single-environment.md)       | Free-tier hosting on one environment                  | Accepted                          |
