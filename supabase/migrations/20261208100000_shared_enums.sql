-- Phase 4 (ADR 0005): enum values for contributions. Kept in its own
-- migration: a new enum value cannot be used in the transaction that adds it.
alter type public.journal_event_type add value if not exists 'contribution';
alter type public.ledger_nominal add value if not exists 'member_contribution';
alter type public.ledger_nominal add value if not exists 'contribution_to_shared';
