-- =============================================================================
-- Phase 4 (ADR 0005 §6): pooled-account contributions with member attribution.
--
--   Shared workspace, event 'contribution':
--     Dr pooled asset account            amount
--     Cr member_contribution (member_id) amount
--   Contributor's Personal workspace, only when a source account is given:
--     Dr contribution_to_shared          amount
--     Cr source bank/cash account        amount
--
--   * Neither side touches income or expense lines, so reports exclude
--     contributions by construction (FINANCIAL_RULES §6).
--   * Both journals post in one transaction. The link lives only on the
--     Personal journal (linked_journal_id), so shared members never see the
--     identifier of a Personal record.
--   * Linked contributions are reversed as a pair, only by the contributor
--     (ADR 0005 Q2). reverse_journal refuses contribution journals.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Columns
-- -----------------------------------------------------------------------------
alter table public.ledger_entries add column member_id uuid;
alter table public.ledger_entries
  add constraint ledger_entries_member_contribution_attributed
  check (nominal is distinct from 'member_contribution' or member_id is not null);
create index ledger_entries_member_idx on public.ledger_entries (workspace_id, member_id)
  where member_id is not null;

-- Attribution must name someone who is (or was) a member of the line's
-- workspace. New contributions additionally require an ACTIVE member; that
-- check is in record_contribution, so reversals of a former member's
-- contribution still post.
create function private.validate_ledger_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.member_id is not null and not exists (
    select 1 from public.workspace_members
    where workspace_id = new.workspace_id and user_id = new.member_id
  ) then
    raise exception 'attributed member is not a member of this workspace' using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger ledger_entries_validate_member
  before insert on public.ledger_entries
  for each row execute function private.validate_ledger_member();

alter table public.journal_entries
  add column linked_journal_id uuid references public.journal_entries (id);
alter table public.journal_entries
  add constraint journal_entries_linked_contribution_only
  check (linked_journal_id is null or event_type = 'contribution');
create unique index journal_entries_linked_journal_unique
  on public.journal_entries (linked_journal_id) where linked_journal_id is not null;

-- linked_journal_id joins the immutable column set.
create or replace function private.guard_journal_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'posted journals cannot be deleted; post a reversal instead' using errcode = '42501';
  end if;
  if old.status <> 'posted' or new.status <> 'reversed' or new.reversed_by is null
     or (new.id, new.workspace_id, new.effective_date, new.description, new.event_type,
         new.payment_instrument_id, new.reversal_of, new.refund_of, new.linked_journal_id, new.reason,
         new.idempotency_key, new.created_by, new.created_at)
        is distinct from
        (old.id, old.workspace_id, old.effective_date, old.description, old.event_type,
         old.payment_instrument_id, old.reversal_of, old.refund_of, old.linked_journal_id, old.reason,
         old.idempotency_key, old.created_by, old.created_at) then
    raise exception 'posted journals are immutable except for being marked reversed' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Posting core: lines may carry member_id; journals may link to a journal in
-- another workspace. Old signature dropped first (callers resolve at runtime).
-- -----------------------------------------------------------------------------
drop function private.post_journal(uuid, uuid, date, text, public.journal_event_type, jsonb, text, text, uuid, uuid, boolean, uuid);

create function private.post_journal(
  p_workspace_id uuid,
  p_actor_id uuid,
  p_effective_date date,
  p_description text,
  p_event_type public.journal_event_type,
  p_lines jsonb,
  p_idempotency_key text,
  p_reason text default null,
  p_reversal_of uuid default null,
  p_payment_instrument_id uuid default null,
  p_allow_archived boolean default false,
  p_refund_of uuid default null,
  p_linked_journal_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.journal_entries%rowtype;
  v_journal_id uuid;
  v_line jsonb;
  v_line_no smallint := 0;
  v_account_id uuid;
  v_nominal public.ledger_nominal;
  v_category_id uuid;
  v_member_id uuid;
  v_side public.ledger_side;
  v_amount bigint;
  v_debits numeric := 0;
  v_credits numeric := 0;
  v_description text := nullif(btrim(coalesce(p_description, '')), '');
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 120 then
    raise exception 'idempotency key must be 8 to 120 characters' using errcode = '22023';
  end if;

  select * into v_existing
  from public.journal_entries
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.event_type <> p_event_type then
      raise exception 'idempotency key was already used for a different operation' using errcode = '22023';
    end if;
    return v_existing.id;
  end if;

  if p_effective_date is null or p_effective_date > current_date + 366 then
    raise exception 'effective date is missing or too far in the future' using errcode = '22023';
  end if;
  if v_description is not null and char_length(v_description) > 200 then
    raise exception 'description must be at most 200 characters' using errcode = '22023';
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 2 or jsonb_array_length(p_lines) > 20 then
    raise exception 'a journal needs 2 to 20 lines' using errcode = '22023';
  end if;

  begin
    insert into public.journal_entries (
      workspace_id, effective_date, description, event_type, payment_instrument_id,
      reversal_of, refund_of, linked_journal_id, reason, idempotency_key, created_by
    ) values (
      p_workspace_id, p_effective_date, v_description, p_event_type, p_payment_instrument_id,
      p_reversal_of, p_refund_of, p_linked_journal_id, v_reason, p_idempotency_key, p_actor_id
    )
    returning id into v_journal_id;
  exception when unique_violation then
    select * into v_existing
    from public.journal_entries
    where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
    if found then
      return v_existing.id;
    end if;
    raise;
  end;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_line_no := v_line_no + 1;

    if coalesce(v_line ->> 'amount_paise', '') !~ '^[0-9]{1,16}$' then
      raise exception 'line %: amount must be a whole number of paise', v_line_no using errcode = '22023';
    end if;
    v_amount := (v_line ->> 'amount_paise')::bigint;
    perform private.assert_amount(v_amount, format('line %s amount', v_line_no));

    v_side := (v_line ->> 'side')::public.ledger_side;
    v_account_id := (v_line ->> 'account_id')::uuid;
    v_nominal := (v_line ->> 'nominal')::public.ledger_nominal;
    v_category_id := (v_line ->> 'category_id')::uuid;
    v_member_id := (v_line ->> 'member_id')::uuid;

    if (v_account_id is null) = (v_nominal is null) then
      raise exception 'line %: exactly one of account or nominal is required', v_line_no using errcode = '22023';
    end if;

    if v_account_id is not null and not exists (
      select 1 from public.accounts
      where id = v_account_id and workspace_id = p_workspace_id
        and (status = 'active' or p_allow_archived)
    ) then
      raise exception 'line %: account not found or archived', v_line_no using errcode = '22023';
    end if;

    insert into public.ledger_entries (
      workspace_id, journal_id, line_no, account_id, nominal, category_id, member_id, side, amount_paise
    ) values (
      p_workspace_id, v_journal_id, v_line_no, v_account_id, v_nominal, v_category_id, v_member_id, v_side, v_amount
    );

    if v_side = 'debit' then
      v_debits := v_debits + v_amount;
    else
      v_credits := v_credits + v_amount;
    end if;
  end loop;

  if v_debits <> v_credits then
    raise exception 'journal is unbalanced: debits % <> credits %', v_debits, v_credits using errcode = '23514';
  end if;

  perform private.write_audit_log(
    p_workspace_id, p_actor_id, 'journal.posted', 'journal_entry', v_journal_id,
    jsonb_build_object('event_type', p_event_type, 'lines', v_line_no)
  );

  return v_journal_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Reversal core (no role checks; callers authorize). Copies every line with
-- sides swapped, including category and member attribution.
-- -----------------------------------------------------------------------------
create function private.post_reversal(
  p_workspace_id uuid,
  p_journal_id uuid,
  p_actor uuid,
  p_reason text,
  p_idempotency_key text,
  p_effective_date date
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_journal public.journal_entries%rowtype;
  v_lines jsonb;
  v_reversal_id uuid;
begin
  select * into v_journal from public.journal_entries
  where id = p_journal_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'journal not found in this workspace' using errcode = '22023';
  end if;
  if v_journal.status <> 'posted' then
    raise exception 'journal is already reversed' using errcode = '22023';
  end if;

  select jsonb_agg(
           jsonb_strip_nulls(jsonb_build_object(
             'side', case side when 'debit' then 'credit' else 'debit' end,
             'amount_paise', amount_paise::text,
             'account_id', account_id,
             'nominal', nominal,
             'category_id', category_id,
             'member_id', member_id))
           order by line_no)
    into v_lines
  from public.ledger_entries
  where journal_id = p_journal_id;

  v_reversal_id := private.post_journal(
    p_workspace_id, p_actor, p_effective_date,
    left('Reversal: ' || coalesce(v_journal.description, v_journal.event_type::text), 200),
    'reversal', v_lines, p_idempotency_key, p_reason, p_journal_id, null, true
  );

  update public.journal_entries
  set status = 'reversed', reversed_by = v_reversal_id
  where id = p_journal_id;

  perform private.write_audit_log(
    p_workspace_id, p_actor, 'journal.reversed', 'journal_entry', p_journal_id,
    jsonb_build_object('reversal_id', v_reversal_id)
  );
  return v_reversal_id;
end;
$$;

-- reverse_journal: unchanged checks, now posting through post_reversal (which
-- also copies member attribution) and refusing contribution journals.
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
  if v_journal.event_type = 'contribution' then
    raise exception 'use reverse_contribution to reverse a contribution' using errcode = '22023';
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

  return private.post_reversal(p_workspace_id, p_journal_id, v_actor, p_reason, p_idempotency_key, p_effective_date);
end;
$$;

-- -----------------------------------------------------------------------------
-- Contributions
-- -----------------------------------------------------------------------------
create function public.record_contribution(
  p_workspace_id uuid,
  p_pooled_account_id uuid,
  p_amount_paise bigint,
  p_effective_date date,
  p_description text,
  p_idempotency_key text,
  p_source_account_id uuid default null,
  p_contributor_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin', 'member']::public.workspace_role[]);
  v_role public.workspace_role := private.caller_role(p_workspace_id);
  v_contributor uuid := coalesce(p_contributor_id, v_actor);
  v_workspace public.workspaces%rowtype;
  v_existing public.journal_entries%rowtype;
  v_personal_id uuid;
  v_shared_id uuid;
  v_personal_journal uuid;
begin
  select * into v_workspace from public.workspaces where id = p_workspace_id;
  if v_workspace.type = 'personal' then
    raise exception 'contributions go into a Duo or Group workspace' using errcode = '22023';
  end if;
  perform private.assert_amount(p_amount_paise);

  -- Idempotent retry returns the original contribution unchanged.
  select * into v_existing from public.journal_entries
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.event_type <> 'contribution' then
      raise exception 'idempotency key was already used for a different operation' using errcode = '22023';
    end if;
    return v_existing.id;
  end if;

  if v_contributor <> v_actor then
    if p_source_account_id is not null then
      raise exception 'you can only contribute from your own accounts' using errcode = '42501';
    end if;
    if v_role not in ('owner', 'admin') then
      raise exception 'only owners and admins can record a contribution for another member' using errcode = '42501';
    end if;
    if not exists (select 1 from public.workspace_members
                   where workspace_id = p_workspace_id and user_id = v_contributor and status = 'active') then
      raise exception 'the contributor must be an active member' using errcode = '22023';
    end if;
  end if;

  perform private.posting_account(p_workspace_id, p_pooled_account_id, private.funding_types(), 'pooled');

  if p_source_account_id is not null then
    -- Only the caller's own Personal workspace can be the source.
    select id into v_personal_id from public.workspaces where owner_id = v_actor and type = 'personal';
    perform private.require_workspace_role(v_personal_id, array['owner']::public.workspace_role[]);
    perform private.posting_account(v_personal_id, p_source_account_id, private.funding_types(), 'source');
  end if;

  v_shared_id := private.post_journal(
    p_workspace_id, v_actor, p_effective_date, p_description, 'contribution',
    jsonb_build_array(
      private.line('debit', p_amount_paise, p_pooled_account_id),
      private.line('credit', p_amount_paise, null, 'member_contribution')
        || jsonb_build_object('member_id', v_contributor)),
    p_idempotency_key
  );

  if p_source_account_id is not null then
    v_personal_journal := private.post_journal(
      v_personal_id, v_actor, p_effective_date,
      left('Contribution to ' || v_workspace.name, 200), 'contribution',
      jsonb_build_array(
        private.line('debit', p_amount_paise, null, 'contribution_to_shared'),
        private.line('credit', p_amount_paise, p_source_account_id)),
      'contribution-source:' || v_shared_id::text,
      null, null, null, false, null, v_shared_id
    );
  end if;

  perform private.write_audit_log(p_workspace_id, v_actor, 'contribution.recorded', 'journal_entry', v_shared_id,
    jsonb_build_object('linked', v_personal_journal is not null, 'on_behalf', v_contributor <> v_actor));
  return v_shared_id;
end;
$$;

create function public.reverse_contribution(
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
  v_role public.workspace_role := private.caller_role(p_workspace_id);
  v_journal public.journal_entries%rowtype;
  v_counterpart public.journal_entries%rowtype;
  v_existing public.journal_entries%rowtype;
  v_contributor uuid;
  v_reversal_id uuid;
begin
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'a reason is required to reverse a contribution' using errcode = '22023';
  end if;

  select * into v_journal from public.journal_entries
  where id = p_journal_id and workspace_id = p_workspace_id
  for update;
  if not found or v_journal.event_type <> 'contribution' then
    raise exception 'contribution not found in this workspace' using errcode = '22023';
  end if;

  select * into v_existing from public.journal_entries
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.reversal_of is distinct from p_journal_id then
      raise exception 'idempotency key was already used for a different operation' using errcode = '22023';
    end if;
    return v_existing.id;
  end if;
  if v_journal.status <> 'posted' then
    raise exception 'contribution is already reversed' using errcode = '22023';
  end if;

  select member_id into v_contributor from public.ledger_entries
  where journal_id = p_journal_id and nominal = 'member_contribution' limit 1;
  select * into v_counterpart from public.journal_entries
  where linked_journal_id = p_journal_id
  for update;

  if v_counterpart.id is not null then
    -- ADR 0005 Q2: only the contributor, who can see both sides.
    if v_actor <> v_counterpart.created_by then
      raise exception 'only the contributor can reverse a contribution from their personal account'
        using errcode = '42501';
    end if;
  elsif v_actor <> v_contributor and v_role not in ('owner', 'admin') then
    raise exception 'members can only reverse their own contributions' using errcode = '42501';
  end if;

  v_reversal_id := private.post_reversal(p_workspace_id, p_journal_id, v_actor, p_reason, p_idempotency_key,
                                         p_effective_date);
  if v_counterpart.id is not null then
    perform private.post_reversal(v_counterpart.workspace_id, v_counterpart.id, v_actor, p_reason,
                                  'contribution-reversal:' || p_journal_id::text, p_effective_date);
  end if;

  perform private.write_audit_log(p_workspace_id, v_actor, 'contribution.reversed', 'journal_entry', p_journal_id,
    jsonb_build_object('reversal_id', v_reversal_id, 'linked', v_counterpart.id is not null));
  return v_reversal_id;
end;
$$;

-- Net contributions per member (reversals net out). RLS applies.
create function public.contributions_by_member(p_workspace_id uuid, p_from date default null, p_to date default null)
returns table (member_id uuid, contributed_paise text)
language sql
stable
security invoker
set search_path = ''
as $$
  select l.member_id,
         sum(case l.side when 'credit' then l.amount_paise else -l.amount_paise end)::text
  from public.ledger_entries l
  join public.journal_entries j on j.id = l.journal_id
  where l.workspace_id = p_workspace_id
    and l.nominal = 'member_contribution'
    and (p_from is null or j.effective_date >= p_from)
    and (p_to is null or j.effective_date <= p_to)
  group by l.member_id
  having sum(case l.side when 'credit' then l.amount_paise else -l.amount_paise end) <> 0
  order by 2 desc;
$$;

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_active_member(uuid) to authenticated;
grant execute on function private.has_workspace_role(uuid, public.workspace_role[]) to authenticated;

revoke all on function
  public.reverse_journal(uuid, uuid, text, text, date),
  public.record_contribution(uuid, uuid, bigint, date, text, text, uuid, uuid),
  public.reverse_contribution(uuid, uuid, text, text, date),
  public.contributions_by_member(uuid, date, date)
  from public, anon, authenticated;

grant execute on function
  public.reverse_journal(uuid, uuid, text, text, date),
  public.record_contribution(uuid, uuid, bigint, date, text, text, uuid, uuid),
  public.reverse_contribution(uuid, uuid, text, text, date),
  public.contributions_by_member(uuid, date, date)
  to authenticated;
