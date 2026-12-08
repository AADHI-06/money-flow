-- =============================================================================
-- Idempotency keys must match the target of a retried reversal or refund.
--
-- Bug fixed (found in the 2026-12-08 handover audit): reverse_journal and
-- record_refund only checked that an existing journal with the same key had
-- the same event type. Reusing a reversal key for a DIFFERENT journal returned
-- the earlier reversal's id and then marked the second journal 'reversed'
-- with no reversal lines, so its status no longer matched the ledger.
--
-- Both functions keep their signatures, grants and accounting behaviour; only
-- the retry branch changes. A genuine retry (same key, same target) still
-- returns the original id. Non-destructive: no data or schema changes.
-- =============================================================================

create or replace function public.record_refund(
  p_workspace_id uuid,
  p_original_journal_id uuid,
  p_amount_paise bigint,
  p_effective_date date,
  p_description text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin', 'member']::public.workspace_role[]);
  v_original public.journal_entries%rowtype;
  v_funding_account uuid;
  v_category uuid;
  v_existing public.journal_entries%rowtype;
begin
  perform private.assert_amount(p_amount_paise);

  -- Idempotent retry: the key must belong to a refund of THIS original.
  select * into v_existing from public.journal_entries
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.event_type <> 'refund' or v_existing.refund_of is distinct from p_original_journal_id then
      raise exception 'idempotency key was already used for a different operation' using errcode = '22023';
    end if;
    return v_existing.id;
  end if;

  -- Lock the original so concurrent refunds cannot exceed its amount.
  select * into v_original
  from public.journal_entries
  where id = p_original_journal_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'original transaction not found in this workspace' using errcode = '22023';
  end if;
  if v_original.event_type not in ('expense', 'credit_card_purchase') then
    raise exception 'only expenses and card purchases can be refunded' using errcode = '22023';
  end if;
  if v_original.status <> 'posted' then
    raise exception 'a reversed transaction cannot be refunded' using errcode = '22023';
  end if;
  if p_amount_paise > private.refundable_remaining(p_original_journal_id) then
    raise exception 'refund exceeds the amount still refundable' using errcode = '22023';
  end if;

  select account_id into v_funding_account
  from public.ledger_entries
  where journal_id = p_original_journal_id and account_id is not null and side = 'credit'
  limit 1;
  select category_id into v_category
  from public.ledger_entries
  where journal_id = p_original_journal_id and nominal = 'expense'
  limit 1;

  perform private.posting_account(
    p_workspace_id, v_funding_account,
    private.funding_types() || 'credit_card'::public.account_type, 'refund destination'
  );

  return private.post_journal(
    p_workspace_id, v_actor, p_effective_date,
    coalesce(nullif(btrim(coalesce(p_description, '')), ''), left('Refund: ' || coalesce(v_original.description, 'expense'), 200)),
    'refund',
    jsonb_build_array(
      private.line('debit', p_amount_paise, v_funding_account),
      private.line('credit', p_amount_paise, null, 'expense', v_category)),
    p_idempotency_key,
    null, null, null, false, p_original_journal_id
  );
end;
$$;

create or replace function public.reverse_journal(
  p_workspace_id uuid,
  p_journal_id uuid,
  p_reason text,
  p_idempotency_key text,
  p_effective_date date default current_date
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin', 'member']::public.workspace_role[]);
  v_journal public.journal_entries%rowtype;
  v_role public.workspace_role;
  v_lines jsonb;
  v_reversal_id uuid;
  v_existing public.journal_entries%rowtype;
begin
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'a reason is required to reverse a journal' using errcode = '22023';
  end if;

  select * into v_journal
  from public.journal_entries
  where id = p_journal_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'journal not found in this workspace' using errcode = '22023';
  end if;

  -- Idempotent retry: the key must belong to the reversal of THIS journal.
  -- Without this check a key reused from another reversal made post_journal
  -- return that other reversal's id, and this journal was then marked
  -- reversed although none of its lines were reversed.
  select * into v_existing from public.journal_entries
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.reversal_of is distinct from p_journal_id then
      raise exception 'idempotency key was already used for a different operation' using errcode = '22023';
    end if;
    return v_existing.id;
  end if;

  if v_journal.status = 'reversed' then
    raise exception 'journal is already reversed' using errcode = '22023';
  end if;
  if v_journal.event_type = 'reversal' then
    raise exception 'a reversal cannot itself be reversed; post a new entry instead' using errcode = '22023';
  end if;
  if exists (select 1 from public.journal_entries
             where refund_of = p_journal_id and status = 'posted') then
    raise exception 'reverse the refunds of this transaction first' using errcode = '22023';
  end if;

  select role into v_role from public.workspace_members
  where workspace_id = p_workspace_id and user_id = v_actor and status = 'active';
  if v_role = 'member' and v_journal.created_by <> v_actor then
    raise exception 'members can only reverse journals they posted' using errcode = '42501';
  end if;

  select jsonb_agg(
           jsonb_strip_nulls(jsonb_build_object(
             'side', case side when 'debit' then 'credit' else 'debit' end,
             'amount_paise', amount_paise::text,
             'account_id', account_id,
             'nominal', nominal,
             'category_id', category_id))
           order by line_no)
    into v_lines
  from public.ledger_entries
  where journal_id = p_journal_id;

  v_reversal_id := private.post_journal(
    p_workspace_id, v_actor, p_effective_date,
    left('Reversal: ' || coalesce(v_journal.description, v_journal.event_type::text), 200),
    'reversal', v_lines, p_idempotency_key, p_reason, p_journal_id, null, true
  );

  update public.journal_entries
  set status = 'reversed', reversed_by = v_reversal_id
  where id = p_journal_id;

  perform private.write_audit_log(
    p_workspace_id, v_actor, 'journal.reversed', 'journal_entry', p_journal_id,
    jsonb_build_object('reversal_id', v_reversal_id)
  );
  return v_reversal_id;
end;
$$;
