-- =============================================================================
-- Phase 5 (ADR 0006): expense splits, member balances and settlements.
--
--   A member-paid shared expense (record_split_expense):
--     Shared workspace, event 'expense':
--       Dr expense (category)              amount
--       Cr member_paid (member_id = payer) amount
--     Payer's Personal workspace, only when a source account is given,
--     event 'expense_for_shared' (linked_journal_id -> shared journal):
--       Dr shared_balance                  amount
--       Cr source bank/cash/card           amount
--     plus expense_splits + split_participants (allocation, never ledger lines).
--
--   A settlement (record_settlement) is a row in settlements. No shared
--   journal: no shared account changes. Each party may link THEIR OWN
--   Personal side (event 'settlement', linked_settlement_id):
--       payer: Dr shared_balance / Cr bank or cash
--       payee: Dr bank or cash   / Cr shared_balance
--
--   * Nothing here posts income or expense lines except the single shared
--     expense line, so reports need no change (FINANCIAL_RULES §5, §6).
--   * Balances are derived (member_balances, pairwise_balances), never stored.
--   * Pool-funded expenses are not split (Q1); settlements apply to the
--     balance between two people (Q2); no confirmation, only the recorder
--     reverses (Q3); split expenses cannot be refunded (Q4).
-- =============================================================================

create type public.split_method as enum ('equal', 'exact', 'percentage', 'weights');
create type public.split_status as enum ('active', 'void');
create type public.settlement_status as enum ('posted', 'reversed');

alter table public.ledger_entries
  add constraint ledger_entries_member_paid_attributed
  check (nominal is distinct from 'member_paid' or member_id is not null);

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table public.expense_splits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  journal_id uuid not null,
  payer_id uuid not null,
  method public.split_method not null,
  total_paise bigint not null
    constraint expense_splits_total_range check (total_paise between 1 and 1000000000000000),
  status public.split_status not null default 'active',
  voided_at timestamptz,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  constraint expense_splits_workspace_id_id_key unique (workspace_id, id),
  constraint expense_splits_journal_unique unique (journal_id),
  constraint expense_splits_journal_fkey
    foreign key (workspace_id, journal_id) references public.journal_entries (workspace_id, id),
  constraint expense_splits_voided_at_matches_status check ((status = 'void') = (voided_at is not null))
);

comment on table public.expense_splits is
  'Who bears a member-paid shared expense (ADR 0006). Allocation only; never ledger lines.';

create index expense_splits_workspace_idx on public.expense_splits (workspace_id, status);

create table public.split_participants (
  split_id uuid not null,
  workspace_id uuid not null,
  member_id uuid not null,
  share_paise bigint not null
    constraint split_participants_share_range check (share_paise between 1 and 1000000000000000),
  input_value bigint
    constraint split_participants_input_positive check (input_value is null or input_value > 0),
  position smallint not null
    constraint split_participants_position_range check (position between 1 and 50),
  primary key (split_id, member_id),
  constraint split_participants_position_unique unique (split_id, position),
  constraint split_participants_split_fkey
    foreign key (workspace_id, split_id) references public.expense_splits (workspace_id, id)
);

create index split_participants_member_idx on public.split_participants (workspace_id, member_id);

create table public.settlements (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  from_id uuid not null,
  to_id uuid not null,
  amount_paise bigint not null
    constraint settlements_amount_range check (amount_paise between 1 and 1000000000000000),
  effective_date date not null,
  note text
    constraint settlements_note_valid check (note is null or (char_length(note) between 1 and 200 and note = btrim(note))),
  status public.settlement_status not null default 'posted',
  reason text
    constraint settlements_reason_valid check (reason is null or char_length(reason) between 1 and 200),
  reversed_at timestamptz,
  reversed_by uuid,
  created_by uuid not null,
  idempotency_key text not null
    constraint settlements_idempotency_key_length check (char_length(idempotency_key) between 8 and 100),
  created_at timestamptz not null default now(),
  constraint settlements_workspace_id_id_key unique (workspace_id, id),
  constraint settlements_idempotency_unique unique (workspace_id, idempotency_key),
  constraint settlements_distinct_parties check (from_id <> to_id),
  constraint settlements_reversal_fields check (
    (status = 'reversed') = (reversed_at is not null and reversed_by is not null and reason is not null)
  )
);

comment on table public.settlements is
  'Money paid between two members (ADR 0006 §5). Reduces what one owes the other; never income or expense.';

create index settlements_workspace_idx on public.settlements (workspace_id, status);

-- Every person named must be (or have been) a member of the workspace.
create function private.validate_split_people()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_people uuid[];
begin
  v_people := case tg_table_name
    when 'expense_splits' then array[(v_row ->> 'payer_id')::uuid]
    when 'split_participants' then array[(v_row ->> 'member_id')::uuid]
    else array[(v_row ->> 'from_id')::uuid, (v_row ->> 'to_id')::uuid]
  end;
  if exists (
    select 1 from unnest(v_people) p
    where not exists (select 1 from public.workspace_members
                      where workspace_id = new.workspace_id and user_id = p)
  ) then
    raise exception 'everyone in a split or settlement must be a member of this workspace' using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger expense_splits_validate_people before insert on public.expense_splits
  for each row execute function private.validate_split_people();
create trigger split_participants_validate_people before insert on public.split_participants
  for each row execute function private.validate_split_people();
create trigger settlements_validate_people before insert on public.settlements
  for each row execute function private.validate_split_people();

-- Append-only: a split may only become void; participants never change.
create function private.guard_expense_split()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'splits cannot be deleted; reverse the expense instead' using errcode = '42501';
  end if;
  if old.status <> 'active' or new.status <> 'void' or new.voided_at is null
     or (new.id, new.workspace_id, new.journal_id, new.payer_id, new.method, new.total_paise,
         new.created_by, new.created_at)
        is distinct from
        (old.id, old.workspace_id, old.journal_id, old.payer_id, old.method, old.total_paise,
         old.created_by, old.created_at) then
    raise exception 'splits are immutable except for being voided' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger expense_splits_guard before update or delete on public.expense_splits
  for each row execute function private.guard_expense_split();

create function private.prevent_split_participant_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'split shares are immutable' using errcode = '42501';
end;
$$;

create trigger split_participants_immutable before update or delete on public.split_participants
  for each row execute function private.prevent_split_participant_mutation();

create function private.guard_settlement()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'settlements cannot be deleted; reverse them instead' using errcode = '42501';
  end if;
  if old.status <> 'posted' or new.status <> 'reversed'
     or (new.id, new.workspace_id, new.from_id, new.to_id, new.amount_paise, new.effective_date,
         new.note, new.created_by, new.idempotency_key, new.created_at)
        is distinct from
        (old.id, old.workspace_id, old.from_id, old.to_id, old.amount_paise, old.effective_date,
         old.note, old.created_by, old.idempotency_key, old.created_at) then
    raise exception 'settlements are immutable except for being reversed' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger settlements_guard before update or delete on public.settlements
  for each row execute function private.guard_settlement();

-- Checked at COMMIT: a split's shares add up to its total exactly.
create function private.check_split_total()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_sum numeric;
  v_count integer;
begin
  select coalesce(sum(share_paise), 0), count(*) into v_sum, v_count
  from public.split_participants where split_id = new.id;
  if v_count = 0 or v_sum <> new.total_paise then
    raise exception 'split shares (%) must add up to the total (%)', v_sum, new.total_paise using errcode = '23514';
  end if;
  return null;
end;
$$;

create constraint trigger expense_splits_total_matches
  after insert on public.expense_splits
  deferrable initially deferred
  for each row execute function private.check_split_total();

-- -----------------------------------------------------------------------------
-- Journal links: split expenses link like contributions; settlement journals
-- link to their settlement. Links live only on Personal journals.
-- -----------------------------------------------------------------------------
alter table public.journal_entries drop constraint journal_entries_linked_contribution_only;
alter table public.journal_entries
  add constraint journal_entries_linked_journal_events
  check (linked_journal_id is null or event_type in ('contribution', 'expense_for_shared'));

alter table public.journal_entries
  add column linked_settlement_id uuid references public.settlements (id);
alter table public.journal_entries
  add constraint journal_entries_settlement_link
  check ((event_type = 'settlement') = (linked_settlement_id is not null));
-- One live link per settlement per Personal workspace.
create unique index journal_entries_settlement_link_unique
  on public.journal_entries (linked_settlement_id, workspace_id)
  where linked_settlement_id is not null and status = 'posted';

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
         new.payment_instrument_id, new.reversal_of, new.refund_of, new.linked_journal_id,
         new.linked_settlement_id, new.reason, new.idempotency_key, new.created_by, new.created_at)
        is distinct from
        (old.id, old.workspace_id, old.effective_date, old.description, old.event_type,
         old.payment_instrument_id, old.reversal_of, old.refund_of, old.linked_journal_id,
         old.linked_settlement_id, old.reason, old.idempotency_key, old.created_by, old.created_at) then
    raise exception 'posted journals are immutable except for being marked reversed' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Posting core: adds p_linked_settlement_id. Old signature dropped first
-- (callers resolve at runtime and pass arguments by position).
-- -----------------------------------------------------------------------------
drop function private.post_journal(uuid, uuid, date, text, public.journal_event_type, jsonb, text, text, uuid, uuid, boolean, uuid, uuid);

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
  p_linked_journal_id uuid default null,
  p_linked_settlement_id uuid default null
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
      reversal_of, refund_of, linked_journal_id, linked_settlement_id, reason, idempotency_key, created_by
    ) values (
      p_workspace_id, p_effective_date, v_description, p_event_type, p_payment_instrument_id,
      p_reversal_of, p_refund_of, p_linked_journal_id, p_linked_settlement_id, v_reason, p_idempotency_key, p_actor_id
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
-- Allocation (ADR 0006 §3). Pure: no membership checks. Mirrored in
-- src/lib/money/splits.ts; both run tests/fixtures/split-allocation.json.
-- p_participants: [{ "member_id": uuid, "value": "<integer>" (not for equal) }]
-- -----------------------------------------------------------------------------
create function private.allocate_split(
  p_total bigint,
  p_method public.split_method,
  p_participants jsonb
)
returns table (member_id uuid, share_paise bigint, input_value bigint, pos integer, got_remainder boolean)
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_n integer;
  v_ids uuid[];
  v_raw text[];
  v_vals numeric[];
  v_shares numeric[];
  v_rem numeric[];
  v_extra boolean[];
  v_wsum numeric := 0;
  v_leftover integer;
  v_order integer[];
  i integer;
begin
  perform private.assert_amount(p_total);
  if p_method is null then
    raise exception 'choose how to split the expense' using errcode = '22023';
  end if;
  if jsonb_typeof(p_participants) is distinct from 'array' then
    raise exception 'participants must be a list' using errcode = '22023';
  end if;
  v_n := jsonb_array_length(p_participants);
  if v_n < 1 or v_n > 50 then
    raise exception 'choose 1 to 50 people to split with' using errcode = '22023';
  end if;

  select array_agg((e ->> 'member_id')::uuid order by (e ->> 'member_id')::uuid),
         array_agg(e ->> 'value' order by (e ->> 'member_id')::uuid)
    into v_ids, v_raw
  from jsonb_array_elements(p_participants) e;

  if (select count(distinct x) from unnest(v_ids) x) <> v_n or array_position(v_ids, null) is not null then
    raise exception 'each person can appear only once' using errcode = '22023';
  end if;

  v_shares := array_fill(0::numeric, array[v_n]);
  v_extra := array_fill(false, array[v_n]);

  if p_method = 'equal' then
    v_leftover := (p_total % v_n)::integer;
    for i in 1 .. v_n loop
      v_shares[i] := (p_total / v_n) + case when i <= v_leftover then 1 else 0 end;
      v_extra[i] := i <= v_leftover;
    end loop;
  else
    v_vals := array_fill(0::numeric, array[v_n]);
    for i in 1 .. v_n loop
      if coalesce(v_raw[i], '') !~ '^[0-9]{1,16}$' then
        raise exception 'enter a whole-number value for everyone in the split' using errcode = '22023';
      end if;
      v_vals[i] := v_raw[i]::numeric;
      v_wsum := v_wsum + v_vals[i];
    end loop;

    if p_method = 'exact' then
      if v_wsum <> p_total then
        raise exception 'the shares must add up to the total exactly' using errcode = '22023';
      end if;
      v_shares := v_vals;
    else
      if p_method = 'percentage' then
        if exists (select 1 from unnest(v_vals) v where v < 1 or v > 10000) then
          raise exception 'each percentage must be between 0.01%% and 100%%' using errcode = '22023';
        end if;
        if v_wsum <> 10000 then
          raise exception 'the percentages must add up to 100%%' using errcode = '22023';
        end if;
      elsif exists (select 1 from unnest(v_vals) v where v < 1 or v > 1000) then
        raise exception 'each weight must be a whole number from 1 to 1000' using errcode = '22023';
      end if;

      v_rem := array_fill(0::numeric, array[v_n]);
      for i in 1 .. v_n loop
        v_shares[i] := floor(p_total::numeric * v_vals[i] / v_wsum);
        v_rem[i] := mod(p_total::numeric * v_vals[i], v_wsum);
      end loop;
      v_leftover := (p_total - (select sum(s) from unnest(v_shares) s))::integer;
      select array_agg(o.idx order by o.r desc, o.idx) into v_order
      from unnest(v_rem) with ordinality as o(r, idx);
      for i in 1 .. v_leftover loop
        v_shares[v_order[i]] := v_shares[v_order[i]] + 1;
        v_extra[v_order[i]] := true;
      end loop;
    end if;
  end if;

  if exists (select 1 from unnest(v_shares) s where s < 1) then
    raise exception 'everyone in the split needs a share of at least 1 paisa' using errcode = '22023';
  end if;

  for i in 1 .. v_n loop
    member_id := v_ids[i];
    share_paise := v_shares[i]::bigint;
    input_value := case when p_method = 'equal' then null else v_vals[i]::bigint end;
    pos := i;
    got_remainder := v_extra[i];
    return next;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Balances (derived). Positive pair_owed = p_debtor owes p_creditor.
-- -----------------------------------------------------------------------------
create function private.pair_owed(p_workspace_id uuid, p_debtor uuid, p_creditor uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(a), 0)::bigint from (
    select case when sp.member_id = p_debtor then sp.share_paise else -sp.share_paise end as a
    from public.split_participants sp
    join public.expense_splits s on s.id = sp.split_id
    where s.workspace_id = p_workspace_id and s.status = 'active'
      and ((sp.member_id = p_debtor and s.payer_id = p_creditor)
        or (sp.member_id = p_creditor and s.payer_id = p_debtor))
    union all
    select case when st.from_id = p_debtor then -st.amount_paise else st.amount_paise end
    from public.settlements st
    where st.workspace_id = p_workspace_id and st.status = 'posted'
      and ((st.from_id = p_debtor and st.to_id = p_creditor)
        or (st.from_id = p_creditor and st.to_id = p_debtor))
  ) flows;
$$;

-- Net balance per member: paid - shares + settlements paid - settlements
-- received. Positive = others owe them. Sums to zero. RLS applies.
create function public.member_balances(p_workspace_id uuid)
returns table (
  member_id uuid,
  paid_paise text,
  share_paise text,
  settled_out_paise text,
  settled_in_paise text,
  net_paise text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with paid as (
    select s.payer_id as m, sum(s.total_paise) as a from public.expense_splits s
    where s.workspace_id = p_workspace_id and s.status = 'active' group by 1
  ), shares as (
    select sp.member_id as m, sum(sp.share_paise) as a
    from public.split_participants sp join public.expense_splits s on s.id = sp.split_id
    where s.workspace_id = p_workspace_id and s.status = 'active' group by 1
  ), sout as (
    select st.from_id as m, sum(st.amount_paise) as a from public.settlements st
    where st.workspace_id = p_workspace_id and st.status = 'posted' group by 1
  ), sin as (
    select st.to_id as m, sum(st.amount_paise) as a from public.settlements st
    where st.workspace_id = p_workspace_id and st.status = 'posted' group by 1
  ), people as (
    select m from paid union select m from shares union select m from sout union select m from sin
  )
  select p.m,
         coalesce(paid.a, 0)::text,
         coalesce(shares.a, 0)::text,
         coalesce(sout.a, 0)::text,
         coalesce(sin.a, 0)::text,
         (coalesce(paid.a, 0) - coalesce(shares.a, 0) + coalesce(sout.a, 0) - coalesce(sin.a, 0))::text
  from people p
  left join paid on paid.m = p.m
  left join shares on shares.m = p.m
  left join sout on sout.m = p.m
  left join sin on sin.m = p.m
  order by (coalesce(paid.a, 0) - coalesce(shares.a, 0) + coalesce(sout.a, 0) - coalesce(sin.a, 0)) desc, p.m;
$$;

-- Who owes whom, netted per pair. RLS applies.
create function public.pairwise_balances(p_workspace_id uuid)
returns table (debtor_id uuid, creditor_id uuid, amount_paise text)
language sql
stable
security invoker
set search_path = ''
as $$
  with flows as (
    -- A participant owes the payer their share.
    select sp.member_id as d, s.payer_id as c, sp.share_paise as a
    from public.split_participants sp join public.expense_splits s on s.id = sp.split_id
    where s.workspace_id = p_workspace_id and s.status = 'active' and sp.member_id <> s.payer_id
    union all
    -- Paying a settlement reduces the payer's debt: like the payee owing it back.
    select st.to_id, st.from_id, st.amount_paise
    from public.settlements st
    where st.workspace_id = p_workspace_id and st.status = 'posted'
  ), pairs as (
    select least(d, c) as x, greatest(d, c) as y,
           sum(case when d < c then a else -a end) as net
    from flows group by 1, 2
  )
  select case when net > 0 then x else y end,
         case when net > 0 then y else x end,
         abs(net)::text
  from pairs
  where net <> 0
  order by abs(net) desc, 1, 2;
$$;

-- -----------------------------------------------------------------------------
-- Split expenses
-- -----------------------------------------------------------------------------
create function public.record_split_expense(
  p_workspace_id uuid,
  p_payer_id uuid,
  p_amount_paise bigint,
  p_effective_date date,
  p_description text,
  p_category_id uuid,
  p_method public.split_method,
  p_participants jsonb,
  p_idempotency_key text,
  p_source_account_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin', 'member']::public.workspace_role[]);
  v_role public.workspace_role := private.caller_role(p_workspace_id);
  v_payer uuid := coalesce(p_payer_id, v_actor);
  v_workspace public.workspaces%rowtype;
  v_existing public.journal_entries%rowtype;
  v_personal_id uuid;
  v_shared_id uuid;
  v_split_id uuid;
  v_personal_journal uuid;
  v_count integer;
  v_alloc jsonb;
begin
  select * into v_workspace from public.workspaces where id = p_workspace_id;
  if v_workspace.type = 'personal' then
    raise exception 'split expenses belong in a Duo or Group workspace' using errcode = '22023';
  end if;
  perform private.assert_amount(p_amount_paise);

  -- Idempotent retry returns the original split expense unchanged.
  select * into v_existing from public.journal_entries
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    if not exists (select 1 from public.expense_splits where journal_id = v_existing.id) then
      raise exception 'idempotency key was already used for a different operation' using errcode = '22023';
    end if;
    return v_existing.id;
  end if;

  if v_payer <> v_actor then
    if p_source_account_id is not null then
      raise exception 'you can only pay from your own accounts' using errcode = '42501';
    end if;
    if v_role not in ('owner', 'admin') then
      raise exception 'only owners and admins can record an expense paid by another member' using errcode = '42501';
    end if;
  end if;
  if not exists (select 1 from public.workspace_members
                 where workspace_id = p_workspace_id and user_id = v_payer and status = 'active') then
    raise exception 'the payer must be an active member' using errcode = '22023';
  end if;

  -- Shares are computed here, never taken from the client.
  select jsonb_agg(to_jsonb(a)) into v_alloc
  from private.allocate_split(p_amount_paise, p_method, p_participants) a;

  select count(*) into v_count
  from jsonb_to_recordset(v_alloc) as a(member_id uuid)
  where not exists (select 1 from public.workspace_members m
                    where m.workspace_id = p_workspace_id and m.user_id = a.member_id and m.status = 'active');
  if v_count > 0 then
    raise exception 'everyone in the split must be an active member' using errcode = '22023';
  end if;

  if p_source_account_id is not null then
    -- Only the caller's own Personal workspace can be the source.
    select id into v_personal_id from public.workspaces where owner_id = v_actor and type = 'personal';
    perform private.require_workspace_role(v_personal_id, array['owner']::public.workspace_role[]);
    perform private.posting_account(v_personal_id, p_source_account_id,
                                    private.funding_types() || 'credit_card'::public.account_type, 'source');
  end if;

  v_shared_id := private.post_journal(
    p_workspace_id, v_actor, p_effective_date, p_description, 'expense',
    jsonb_build_array(
      private.line('debit', p_amount_paise, null, 'expense', p_category_id),
      private.line('credit', p_amount_paise, null, 'member_paid') || jsonb_build_object('member_id', v_payer)),
    p_idempotency_key
  );

  insert into public.expense_splits (workspace_id, journal_id, payer_id, method, total_paise, created_by)
  values (p_workspace_id, v_shared_id, v_payer, p_method, p_amount_paise, v_actor)
  returning id into v_split_id;

  insert into public.split_participants (split_id, workspace_id, member_id, share_paise, input_value, position)
  select v_split_id, p_workspace_id, a.member_id, a.share_paise, a.input_value, a.pos
  from jsonb_to_recordset(v_alloc) as a(member_id uuid, share_paise bigint, input_value bigint, pos smallint);

  if p_source_account_id is not null then
    v_personal_journal := private.post_journal(
      v_personal_id, v_actor, p_effective_date,
      left('Paid for ' || v_workspace.name
           || coalesce(': ' || nullif(btrim(coalesce(p_description, '')), ''), ''), 200),
      'expense_for_shared',
      jsonb_build_array(
        private.line('debit', p_amount_paise, null, 'shared_balance'),
        private.line('credit', p_amount_paise, p_source_account_id)),
      'split-source:' || v_shared_id::text,
      null, null, null, false, null, v_shared_id
    );
  end if;

  perform private.write_audit_log(p_workspace_id, v_actor, 'split.created', 'expense_split', v_split_id,
    jsonb_build_object('journal_id', v_shared_id, 'method', p_method,
                       'participants', jsonb_array_length(p_participants),
                       'linked', v_personal_journal is not null, 'on_behalf', v_payer <> v_actor));
  return v_shared_id;
end;
$$;

create function public.reverse_split_expense(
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
  v_split public.expense_splits%rowtype;
  v_counterpart public.journal_entries%rowtype;
  v_existing public.journal_entries%rowtype;
  v_reversal_id uuid;
begin
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'a reason is required to reverse a split expense' using errcode = '22023';
  end if;

  select * into v_journal from public.journal_entries
  where id = p_journal_id and workspace_id = p_workspace_id
  for update;
  select * into v_split from public.expense_splits
  where journal_id = p_journal_id and workspace_id = p_workspace_id
  for update;
  if v_journal.id is null or v_split.id is null then
    raise exception 'split expense not found in this workspace' using errcode = '22023';
  end if;

  select * into v_existing from public.journal_entries
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.reversal_of is distinct from p_journal_id then
      raise exception 'idempotency key was already used for a different operation' using errcode = '22023';
    end if;
    return v_existing.id;
  end if;
  if v_journal.status <> 'posted' or v_split.status <> 'active' then
    raise exception 'split expense is already reversed' using errcode = '22023';
  end if;

  select * into v_counterpart from public.journal_entries
  where linked_journal_id = p_journal_id
  for update;

  if v_counterpart.id is not null then
    -- Only the payer can see and reverse their Personal side (ADR 0005 Q2).
    if v_actor <> v_counterpart.created_by then
      raise exception 'only the payer can reverse a split expense paid from their personal account'
        using errcode = '42501';
    end if;
  elsif v_actor <> v_split.created_by and v_role not in ('owner', 'admin') then
    raise exception 'members can only reverse split expenses they recorded' using errcode = '42501';
  end if;

  v_reversal_id := private.post_reversal(p_workspace_id, p_journal_id, v_actor, p_reason, p_idempotency_key,
                                         p_effective_date);
  if v_counterpart.id is not null then
    perform private.post_reversal(v_counterpart.workspace_id, v_counterpart.id, v_actor, p_reason,
                                  'split-reversal:' || p_journal_id::text, p_effective_date);
  end if;

  update public.expense_splits set status = 'void', voided_at = now() where id = v_split.id;

  perform private.write_audit_log(p_workspace_id, v_actor, 'split.voided', 'expense_split', v_split.id,
    jsonb_build_object('journal_id', p_journal_id, 'reversal_id', v_reversal_id,
                       'linked', v_counterpart.id is not null));
  return v_reversal_id;
end;
$$;

-- reverse_journal: as before, and also refuses split expenses and their
-- Personal side (use reverse_split_expense). Personal settlement journals stay
-- reversible here by their owner (to correct the linked account).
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
  if v_journal.event_type = 'expense_for_shared'
     or exists (select 1 from public.expense_splits where journal_id = p_journal_id) then
    raise exception 'use reverse_split_expense to reverse a split expense' using errcode = '22023';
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

-- record_refund: as before, and refuses split expenses (ADR 0006 Q4).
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
  if exists (select 1 from public.expense_splits where journal_id = p_original_journal_id) then
    raise exception 'a split expense cannot be refunded; reverse it and record it again' using errcode = '22023';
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

-- -----------------------------------------------------------------------------
-- Settlements
-- -----------------------------------------------------------------------------
-- Posts the caller's own Personal side of a settlement. No role checks on the
-- shared workspace (callers authorize); the account must be the caller's.
create function private.post_settlement_link(
  p_settlement public.settlements,
  p_actor uuid,
  p_account_id uuid,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_personal_id uuid;
  v_space_name text;
  v_payer boolean := p_actor = p_settlement.from_id;
begin
  if p_actor not in (p_settlement.from_id, p_settlement.to_id) then
    raise exception 'you can only link your own side of a settlement' using errcode = '42501';
  end if;
  select id into v_personal_id from public.workspaces where owner_id = p_actor and type = 'personal';
  perform private.require_workspace_role(v_personal_id, array['owner']::public.workspace_role[]);
  perform private.posting_account(v_personal_id, p_account_id, private.funding_types(), 'personal');

  if exists (select 1 from public.journal_entries
             where linked_settlement_id = p_settlement.id and workspace_id = v_personal_id
               and status = 'posted') then
    raise exception 'your side of this settlement is already linked' using errcode = '22023';
  end if;

  select name into v_space_name from public.workspaces where id = p_settlement.workspace_id;
  return private.post_journal(
    v_personal_id, p_actor, p_settlement.effective_date,
    left('Settlement in ' || v_space_name, 200), 'settlement',
    case when v_payer then
      jsonb_build_array(
        private.line('debit', p_settlement.amount_paise, null, 'shared_balance'),
        private.line('credit', p_settlement.amount_paise, p_account_id))
    else
      jsonb_build_array(
        private.line('debit', p_settlement.amount_paise, p_account_id),
        private.line('credit', p_settlement.amount_paise, null, 'shared_balance'))
    end,
    'sl:' || p_idempotency_key,
    null, null, null, false, null, null, p_settlement.id
  );
end;
$$;

create function public.record_settlement(
  p_workspace_id uuid,
  p_from_id uuid,
  p_to_id uuid,
  p_amount_paise bigint,
  p_effective_date date,
  p_note text,
  p_idempotency_key text,
  p_personal_account_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin', 'member']::public.workspace_role[]);
  v_role public.workspace_role := private.caller_role(p_workspace_id);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_existing public.settlements%rowtype;
  v_settlement public.settlements%rowtype;
  v_owed bigint;
  v_link uuid;
begin
  -- Serialises settlements in this workspace so two cannot both pass the
  -- amount-owed check.
  perform private.require_shared(p_workspace_id);
  perform private.assert_amount(p_amount_paise);
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'idempotency key must be 8 to 100 characters' using errcode = '22023';
  end if;

  select * into v_existing from public.settlements
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    if (v_existing.from_id, v_existing.to_id, v_existing.amount_paise)
       is distinct from (p_from_id, p_to_id, p_amount_paise) then
      raise exception 'idempotency key was already used for a different operation' using errcode = '22023';
    end if;
    return v_existing.id;
  end if;

  if p_from_id is null or p_to_id is null or p_from_id = p_to_id then
    raise exception 'a settlement needs two different people' using errcode = '22023';
  end if;
  if v_actor not in (p_from_id, p_to_id) then
    if v_role not in ('owner', 'admin') then
      raise exception 'you can only record settlements you paid or received' using errcode = '42501';
    end if;
    if p_personal_account_id is not null then
      raise exception 'you can only link your own side of a settlement' using errcode = '42501';
    end if;
  end if;
  if p_effective_date is null or p_effective_date > current_date + 366 then
    raise exception 'effective date is missing or too far in the future' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 200 then
    raise exception 'note must be at most 200 characters' using errcode = '22023';
  end if;

  v_owed := private.pair_owed(p_workspace_id, p_from_id, p_to_id);
  if p_amount_paise > v_owed then
    raise exception 'a settlement cannot be more than what is owed' using errcode = '22023';
  end if;

  insert into public.settlements (workspace_id, from_id, to_id, amount_paise, effective_date, note,
                                  created_by, idempotency_key)
  values (p_workspace_id, p_from_id, p_to_id, p_amount_paise, p_effective_date, v_note,
          v_actor, p_idempotency_key)
  returning * into v_settlement;

  if p_personal_account_id is not null then
    v_link := private.post_settlement_link(v_settlement, v_actor, p_personal_account_id, p_idempotency_key);
  end if;

  perform private.write_audit_log(p_workspace_id, v_actor, 'settlement.created', 'settlement', v_settlement.id,
    jsonb_build_object('amount_paise', p_amount_paise::text, 'full', p_amount_paise = v_owed,
                       'linked', v_link is not null, 'on_behalf', v_actor not in (p_from_id, p_to_id)));
  return v_settlement.id;
end;
$$;

-- Adds the caller's own Personal side to an existing settlement.
create function public.link_settlement_account(
  p_workspace_id uuid,
  p_settlement_id uuid,
  p_account_id uuid,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin', 'member']::public.workspace_role[]);
  v_settlement public.settlements%rowtype;
  v_existing public.journal_entries%rowtype;
  v_journal uuid;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'idempotency key must be 8 to 100 characters' using errcode = '22023';
  end if;
  select * into v_settlement from public.settlements
  where id = p_settlement_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'settlement not found in this workspace' using errcode = '22023';
  end if;

  -- Idempotent retry returns the journal already posted with this key.
  select j.* into v_existing from public.journal_entries j
  join public.workspaces w on w.id = j.workspace_id and w.owner_id = v_actor and w.type = 'personal'
  where j.idempotency_key = 'sl:' || p_idempotency_key;
  if found then
    if v_existing.linked_settlement_id is distinct from p_settlement_id then
      raise exception 'idempotency key was already used for a different operation' using errcode = '22023';
    end if;
    return v_existing.id;
  end if;

  if v_settlement.status <> 'posted' then
    raise exception 'this settlement has been reversed' using errcode = '22023';
  end if;

  v_journal := private.post_settlement_link(v_settlement, v_actor, p_account_id, p_idempotency_key);
  perform private.write_audit_log(p_workspace_id, v_actor, 'settlement.account_linked', 'settlement',
    p_settlement_id, '{}'::jsonb);
  return v_journal;
end;
$$;

-- Only the recorder reverses (ADR 0006 Q3). Also reverses the recorder's own
-- linked Personal side; a counterparty's link stays theirs to reverse.
create function public.reverse_settlement(
  p_workspace_id uuid,
  p_settlement_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin', 'member']::public.workspace_role[]);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_settlement public.settlements%rowtype;
  v_link public.journal_entries%rowtype;
begin
  if v_reason is null or char_length(v_reason) > 200 then
    raise exception 'a reason of at most 200 characters is required to reverse a settlement' using errcode = '22023';
  end if;
  select * into v_settlement from public.settlements
  where id = p_settlement_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'settlement not found in this workspace' using errcode = '22023';
  end if;
  if v_settlement.created_by <> v_actor then
    raise exception 'only the person who recorded a settlement can reverse it' using errcode = '42501';
  end if;
  if v_settlement.status = 'reversed' then
    return; -- idempotent retry
  end if;

  update public.settlements
  set status = 'reversed', reason = v_reason, reversed_at = now(), reversed_by = v_actor
  where id = p_settlement_id;

  select j.* into v_link from public.journal_entries j
  join public.workspaces w on w.id = j.workspace_id and w.owner_id = v_actor and w.type = 'personal'
  where j.linked_settlement_id = p_settlement_id and j.status = 'posted'
  for update of j;
  if v_link.id is not null then
    perform private.post_reversal(v_link.workspace_id, v_link.id, v_actor, v_reason,
                                  'settlement-reversal:' || p_settlement_id::text, current_date);
  end if;

  perform private.write_audit_log(p_workspace_id, v_actor, 'settlement.reversed', 'settlement', p_settlement_id,
    jsonb_build_object('linked', v_link.id is not null));
end;
$$;

-- -----------------------------------------------------------------------------
-- RLS, realtime, grants
-- -----------------------------------------------------------------------------
alter table public.expense_splits enable row level security;
alter table public.split_participants enable row level security;
alter table public.settlements enable row level security;

create policy "Active members read splits"
  on public.expense_splits for select to authenticated
  using ((select private.is_active_member(workspace_id)));
create policy "Active members read split shares"
  on public.split_participants for select to authenticated
  using ((select private.is_active_member(workspace_id)));
create policy "Active members read settlements"
  on public.settlements for select to authenticated
  using ((select private.is_active_member(workspace_id)));

create trigger expense_splits_notify after insert or update on public.expense_splits
  for each row execute function private.notify_workspace_change();
create trigger settlements_notify after insert or update on public.settlements
  for each row execute function private.notify_workspace_change();

revoke all on table public.expense_splits, public.split_participants, public.settlements
  from public, anon, authenticated;
grant select on table public.expense_splits, public.split_participants, public.settlements
  to authenticated;

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_active_member(uuid) to authenticated;
grant execute on function private.has_workspace_role(uuid, public.workspace_role[]) to authenticated;
grant execute on function private.workspace_topic_allowed(text) to authenticated;

revoke all on function
  public.member_balances(uuid),
  public.pairwise_balances(uuid),
  public.record_split_expense(uuid, uuid, bigint, date, text, uuid, public.split_method, jsonb, text, uuid),
  public.reverse_split_expense(uuid, uuid, text, text, date),
  public.reverse_journal(uuid, uuid, text, text, date),
  public.record_refund(uuid, uuid, bigint, date, text, text),
  public.record_settlement(uuid, uuid, uuid, bigint, date, text, text, uuid),
  public.link_settlement_account(uuid, uuid, uuid, text),
  public.reverse_settlement(uuid, uuid, text)
  from public, anon, authenticated;

grant execute on function
  public.member_balances(uuid),
  public.pairwise_balances(uuid),
  public.record_split_expense(uuid, uuid, bigint, date, text, uuid, public.split_method, jsonb, text, uuid),
  public.reverse_split_expense(uuid, uuid, text, text, date),
  public.reverse_journal(uuid, uuid, text, text, date),
  public.record_refund(uuid, uuid, bigint, date, text, text),
  public.record_settlement(uuid, uuid, uuid, bigint, date, text, text, uuid),
  public.link_settlement_account(uuid, uuid, uuid, text),
  public.reverse_settlement(uuid, uuid, text)
  to authenticated;
