-- Phase 5 (ADR 0006): enum values for split expenses and settlements. Kept in
-- its own migration: a new enum value cannot be used in the transaction that
-- adds it.
alter type public.journal_event_type add value if not exists 'expense_for_shared';
alter type public.journal_event_type add value if not exists 'settlement';
alter type public.ledger_nominal add value if not exists 'member_paid';
alter type public.ledger_nominal add value if not exists 'shared_balance';
