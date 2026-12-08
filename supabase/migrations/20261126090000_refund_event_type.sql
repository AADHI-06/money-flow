-- Phase 3: refunds are a distinct journal event type.
-- Kept in its own migration: a new enum value cannot be used in the same
-- transaction that adds it.
alter type public.journal_event_type add value if not exists 'refund';
