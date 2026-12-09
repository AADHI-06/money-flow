-- =============================================================================
-- Phase 8 (ADR 0009): manual investment holdings and analytics.
--
--   Holdings live inside `investment` accounts. Each buy, sell or income
--   posts ONE journal through the existing posting routine and is tagged in
--   investment_transactions (as savings goals tag journals, ADR 0007).
--   Units and cost held are never stored: they are derived from tagged
--   journals that are still posted, plus unit adjustments, so they cannot
--   drift from the ledger.
--     buy:    Dr investment account (amount) [Dr expense fees, Fees & charges]
--             Cr money account (amount + fees)          event investment_purchase
--     sell:   Dr money account (proceeds) / Cr investment account (cost basis)
--             difference to investment_gain / investment_loss  event investment_sale
--             Cost basis = average cost (Q2 (a)), rounded half up to the paisa.
--     income: Dr money account / Cr income (Dividends or Interest earned) (Q5 (a))
--     adjustment: units only (bonus issue, split), with a reason; posts nothing.
--   Units are BIGINT with 6 decimal places (Q3 (a)): 1 unit = 1,000,000.
--   Valuations are memo values (Q1 (a)); the ledger stays at cost.
--
--   Analytics functions are SECURITY INVOKER (RLS applies). Income and
--   expense come only from `income` / `expense` ledger lines, each on its own
--   date (Phase 3 rule, Q4 (a)); realized investment gains are reported
--   separately. Net worth at cost is the ledger as of each date.
-- =============================================================================

create type public.investment_asset_class as enum (
  'shares', 'mutual_fund', 'etf', 'bond', 'fixed_deposit', 'ppf', 'epf', 'nps', 'gold', 'other'
);
create type public.investment_txn_kind as enum ('buy', 'sell', 'income', 'adjustment');

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table public.investment_holdings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  account_id uuid not null,
  name text not null
    constraint investment_holdings_name_valid check (char_length(name) between 1 and 80 and name = btrim(name)),
  asset_class public.investment_asset_class not null,
  status public.account_status not null default 'active',
  archived_at timestamptz,
  created_by uuid not null,
  idempotency_key text not null
    constraint investment_holdings_idempotency_key_length check (char_length(idempotency_key) between 8 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint investment_holdings_workspace_id_id_key unique (workspace_id, id),
  constraint investment_holdings_idempotency_unique unique (workspace_id, idempotency_key),
  constraint investment_holdings_account_fkey
    foreign key (workspace_id, account_id) references public.accounts (workspace_id, id),
  constraint investment_holdings_archived_at_matches_status check ((status = 'archived') = (archived_at is not null))
);

comment on table public.investment_holdings is
  'Manual holdings inside investment accounts (ADR 0009). Units and cost are derived, never stored.';

create index investment_holdings_workspace_idx on public.investment_holdings (workspace_id, status);
create index investment_holdings_account_idx on public.investment_holdings (account_id);

create table public.investment_transactions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  holding_id uuid not null,
  kind public.investment_txn_kind not null,
  journal_id uuid references public.journal_entries (id),
  -- buy/sell: units moved (positive); adjustment: signed change; income: 0.
  units_micro bigint not null
    constraint investment_transactions_units_range check (abs(units_micro) <= 1000000000000000000),
  -- buy: cost added (excl. fees); sell: cost basis removed; income: amount; adjustment: 0.
  amount_paise bigint not null
    constraint investment_transactions_amount_range check (amount_paise between 0 and 1000000000000000),
  fees_paise bigint not null default 0
    constraint investment_transactions_fees_range check (fees_paise between 0 and 1000000000000000),
  proceeds_paise bigint not null default 0
    constraint investment_transactions_proceeds_range check (proceeds_paise between 0 and 1000000000000000),
  reason text
    constraint investment_transactions_reason_length check (reason is null or char_length(reason) between 1 and 200),
  effective_date date not null,
  idempotency_key text
    constraint investment_transactions_idempotency_key_length
    check (idempotency_key is null or char_length(idempotency_key) between 8 and 120),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  constraint investment_transactions_holding_fkey
    foreign key (workspace_id, holding_id) references public.investment_holdings (workspace_id, id),
  constraint investment_transactions_shape check (
    case kind
      when 'adjustment' then journal_id is null and units_micro <> 0 and amount_paise = 0
                             and reason is not null and idempotency_key is not null
      when 'income' then journal_id is not null and units_micro = 0 and amount_paise > 0
      else journal_id is not null and units_micro > 0
    end
  )
);

create unique index investment_transactions_journal_unique
  on public.investment_transactions (journal_id) where journal_id is not null;
create unique index investment_transactions_idempotency_unique
  on public.investment_transactions (workspace_id, idempotency_key) where idempotency_key is not null;
create index investment_transactions_holding_idx on public.investment_transactions (holding_id, effective_date);
create index investment_transactions_workspace_idx on public.investment_transactions (workspace_id);

create table public.investment_valuations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  holding_id uuid not null,
  valued_on date not null,
  value_paise bigint not null
    constraint investment_valuations_value_range check (value_paise between 0 and 1000000000000000),
  created_by uuid not null,
  idempotency_key text not null
    constraint investment_valuations_idempotency_key_length check (char_length(idempotency_key) between 8 and 100),
  created_at timestamptz not null default now(),
  constraint investment_valuations_idempotency_unique unique (workspace_id, idempotency_key),
  constraint investment_valuations_holding_fkey
    foreign key (workspace_id, holding_id) references public.investment_holdings (workspace_id, id)
);

create index investment_valuations_holding_idx on public.investment_valuations (holding_id, valued_on desc, created_at desc);

create trigger investment_holdings_set_updated_at before update on public.investment_holdings
  for each row execute function private.set_updated_at();

-- Tags and valuations are append-only history.
create function private.prevent_investment_history_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'investment history cannot be changed; record a new entry instead' using errcode = '42501';
end;
$$;

create trigger investment_transactions_append_only before update or delete on public.investment_transactions
  for each row execute function private.prevent_investment_history_mutation();
create trigger investment_valuations_append_only before update or delete on public.investment_valuations
  for each row execute function private.prevent_investment_history_mutation();

-- -----------------------------------------------------------------------------
-- Positions (derived)
-- -----------------------------------------------------------------------------
-- Units and cost held now: tagged journals still posted, plus adjustments.
create function private.holding_position(p_holding_id uuid, out units_micro bigint, out cost_paise bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce(sum(case t.kind when 'buy' then t.units_micro when 'sell' then -t.units_micro
                             when 'adjustment' then t.units_micro else 0 end), 0)::bigint,
    coalesce(sum(case t.kind when 'buy' then t.amount_paise when 'sell' then -t.amount_paise else 0 end), 0)::bigint
  from public.investment_transactions t
  left join public.journal_entries j on j.id = t.journal_id
  where t.holding_id = p_holding_id
    and (t.journal_id is null or j.status = 'posted');
$$;

-- Average cost of p_units out of the position, rounded half up (exact numeric).
create function private.average_cost(p_cost bigint, p_units_held bigint, p_units bigint)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select case
    when p_units >= p_units_held then p_cost
    else floor((p_cost::numeric * p_units::numeric) / p_units_held::numeric + 0.5)::bigint
  end;
$$;

-- A reversal must not leave a holding with negative units or cost.
create function private.check_holding_after_reversal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_holding uuid;
  v_pos record;
begin
  select holding_id into v_holding from public.investment_transactions where journal_id = new.id;
  if v_holding is null then
    return null;
  end if;
  perform 1 from public.investment_holdings where id = v_holding for update;
  select * into v_pos from private.holding_position(v_holding);
  if v_pos.units_micro < 0 or v_pos.cost_paise < 0 then
    raise exception 'units from this purchase have since been sold; reverse the sale first'
      using errcode = '22023';
  end if;
  return null;
end;
$$;

create trigger journal_entries_holding_reversal
  after update of status on public.journal_entries
  for each row when (old.status = 'posted' and new.status = 'reversed')
  execute function private.check_holding_after_reversal();

-- Locks and returns an active holding of the workspace.
create function private.active_holding(p_workspace_id uuid, p_holding_id uuid)
returns public.investment_holdings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_holding public.investment_holdings%rowtype;
begin
  select * into v_holding from public.investment_holdings
  where id = p_holding_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'holding not found in this workspace' using errcode = '22023';
  end if;
  if v_holding.status <> 'active' then
    raise exception 'this holding is archived' using errcode = '22023';
  end if;
  return v_holding;
end;
$$;

-- An existing journal for this idempotency key, if it is this holding's
-- entry of this kind; raises if the key was used for something else.
create function private.existing_holding_journal(
  p_workspace_id uuid, p_holding_id uuid, p_kind public.investment_txn_kind, p_key text
)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_journal uuid;
begin
  select id into v_journal from public.journal_entries
  where workspace_id = p_workspace_id and idempotency_key = p_key;
  if v_journal is null then
    return null;
  end if;
  if not exists (select 1 from public.investment_transactions
                 where journal_id = v_journal and holding_id = p_holding_id and kind = p_kind) then
    raise exception 'idempotency key was already used for a different operation' using errcode = '22023';
  end if;
  return v_journal;
end;
$$;

create function private.assert_units(p_units bigint)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_units is null or p_units <= 0 or p_units > 1000000000000000000 then
    raise exception 'units must be more than zero' using errcode = '22023';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Holding setup (owners and admins; Personal owner)
-- -----------------------------------------------------------------------------
create function public.create_holding(
  p_workspace_id uuid,
  p_account_id uuid,
  p_name text,
  p_asset_class public.investment_asset_class,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'idempotency key must be 8 to 100 characters' using errcode = '22023';
  end if;
  select id into v_id from public.investment_holdings
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    return v_id;
  end if;
  if char_length(v_name) not between 1 and 80 then
    raise exception 'holding name must be 1 to 80 characters' using errcode = '22023';
  end if;
  if p_asset_class is null then
    raise exception 'choose an asset class' using errcode = '22023';
  end if;
  perform private.posting_account(p_workspace_id, p_account_id, array['investment']::public.account_type[], 'investment');

  insert into public.investment_holdings (workspace_id, account_id, name, asset_class, created_by, idempotency_key)
  values (p_workspace_id, p_account_id, v_name, p_asset_class, v_actor, p_idempotency_key)
  returning id into v_id;
  perform private.write_audit_log(p_workspace_id, v_actor, 'holding.created', 'investment_holding', v_id,
    jsonb_build_object('asset_class', p_asset_class));
  return v_id;
end;
$$;

create function public.update_holding(
  p_workspace_id uuid,
  p_holding_id uuid,
  p_name text,
  p_asset_class public.investment_asset_class
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_name text := btrim(coalesce(p_name, ''));
begin
  perform private.active_holding(p_workspace_id, p_holding_id);
  if char_length(v_name) not between 1 and 80 then
    raise exception 'holding name must be 1 to 80 characters' using errcode = '22023';
  end if;
  if p_asset_class is null then
    raise exception 'choose an asset class' using errcode = '22023';
  end if;
  update public.investment_holdings set name = v_name, asset_class = p_asset_class where id = p_holding_id;
  perform private.write_audit_log(p_workspace_id, v_actor, 'holding.updated', 'investment_holding', p_holding_id, '{}'::jsonb);
end;
$$;

-- Only an empty holding (no units left) can be archived.
create function public.archive_holding(p_workspace_id uuid, p_holding_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_pos record;
begin
  perform private.active_holding(p_workspace_id, p_holding_id);
  select * into v_pos from private.holding_position(p_holding_id);
  if v_pos.units_micro <> 0 or v_pos.cost_paise <> 0 then
    raise exception 'sell or adjust this holding to zero units before archiving it' using errcode = '22023';
  end if;
  update public.investment_holdings set status = 'archived', archived_at = now() where id = p_holding_id;
  perform private.write_audit_log(p_workspace_id, v_actor, 'holding.archived', 'investment_holding', p_holding_id, '{}'::jsonb);
end;
$$;

-- -----------------------------------------------------------------------------
-- Holding entries (any member)
-- -----------------------------------------------------------------------------
create function public.buy_holding(
  p_workspace_id uuid,
  p_holding_id uuid,
  p_from_account_id uuid,
  p_units_micro bigint,
  p_amount_paise bigint,
  p_fees_paise bigint,
  p_effective_date date,
  p_note text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin', 'member']::public.workspace_role[]);
  v_holding public.investment_holdings%rowtype;
  v_fees bigint := coalesce(p_fees_paise, 0);
  v_lines jsonb;
  v_journal uuid;
begin
  v_holding := private.active_holding(p_workspace_id, p_holding_id);
  v_journal := private.existing_holding_journal(p_workspace_id, p_holding_id, 'buy', p_idempotency_key);
  if v_journal is not null then
    return v_journal;
  end if;
  perform private.assert_units(p_units_micro);
  perform private.assert_amount(p_amount_paise);
  if v_fees < 0 or v_fees > 1000000000000000 then
    raise exception 'fees cannot be negative' using errcode = '22023';
  end if;
  perform private.posting_account(p_workspace_id, p_from_account_id, private.funding_types(), 'source');
  perform private.posting_account(p_workspace_id, v_holding.account_id, array['investment']::public.account_type[], 'investment');

  v_lines := jsonb_build_array(private.line('debit', p_amount_paise, v_holding.account_id));
  if v_fees > 0 then
    v_lines := v_lines || private.line('debit', v_fees, null, 'expense',
      (select id from public.categories where slug = 'fees_charges'));
  end if;
  v_lines := v_lines || private.line('credit', p_amount_paise + v_fees, p_from_account_id);

  v_journal := private.post_journal(
    p_workspace_id, v_actor, p_effective_date,
    coalesce(nullif(btrim(coalesce(p_note, '')), ''), left('Bought ' || v_holding.name, 200)),
    'investment_purchase', v_lines, p_idempotency_key
  );
  insert into public.investment_transactions (workspace_id, holding_id, kind, journal_id, units_micro, amount_paise,
                                              fees_paise, effective_date, created_by)
  values (p_workspace_id, p_holding_id, 'buy', v_journal, p_units_micro, p_amount_paise, v_fees, p_effective_date, v_actor);
  return v_journal;
end;
$$;

create function public.sell_holding(
  p_workspace_id uuid,
  p_holding_id uuid,
  p_to_account_id uuid,
  p_units_micro bigint,
  p_proceeds_paise bigint,
  p_effective_date date,
  p_note text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin', 'member']::public.workspace_role[]);
  v_holding public.investment_holdings%rowtype;
  v_pos record;
  v_basis bigint;
  v_proceeds bigint := coalesce(p_proceeds_paise, 0);
  v_journal uuid;
begin
  v_holding := private.active_holding(p_workspace_id, p_holding_id);
  v_journal := private.existing_holding_journal(p_workspace_id, p_holding_id, 'sell', p_idempotency_key);
  if v_journal is not null then
    return v_journal;
  end if;
  perform private.assert_units(p_units_micro);
  if v_proceeds < 0 or v_proceeds > 1000000000000000 then
    raise exception 'proceeds cannot be negative' using errcode = '22023';
  end if;
  select * into v_pos from private.holding_position(p_holding_id);
  if p_units_micro > v_pos.units_micro then
    raise exception 'that is more units than this holding has' using errcode = '22023';
  end if;
  v_basis := private.average_cost(v_pos.cost_paise, v_pos.units_micro, p_units_micro);
  if v_basis < 1 then
    raise exception 'too few units to sell; the cost of them rounds to zero' using errcode = '22023';
  end if;

  v_journal := public.record_investment_sale(
    p_workspace_id, v_holding.account_id, p_to_account_id, v_proceeds, v_basis, p_effective_date,
    coalesce(nullif(btrim(coalesce(p_note, '')), ''), left('Sold ' || v_holding.name, 200)),
    p_idempotency_key
  );
  insert into public.investment_transactions (workspace_id, holding_id, kind, journal_id, units_micro, amount_paise,
                                              proceeds_paise, effective_date, created_by)
  values (p_workspace_id, p_holding_id, 'sell', v_journal, p_units_micro, v_basis, v_proceeds, p_effective_date, v_actor);
  return v_journal;
end;
$$;

-- Dividends or interest paid into a money account (Q5 (a)).
create function public.record_holding_income(
  p_workspace_id uuid,
  p_holding_id uuid,
  p_to_account_id uuid,
  p_amount_paise bigint,
  p_income_type text,
  p_effective_date date,
  p_note text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin', 'member']::public.workspace_role[]);
  v_holding public.investment_holdings%rowtype;
  v_journal uuid;
begin
  v_holding := private.active_holding(p_workspace_id, p_holding_id);
  v_journal := private.existing_holding_journal(p_workspace_id, p_holding_id, 'income', p_idempotency_key);
  if v_journal is not null then
    return v_journal;
  end if;
  if p_income_type is null or p_income_type not in ('dividend', 'interest') then
    raise exception 'income must be a dividend or interest' using errcode = '22023';
  end if;
  v_journal := public.record_income(
    p_workspace_id, p_to_account_id, p_amount_paise, p_effective_date,
    coalesce(nullif(btrim(coalesce(p_note, '')), ''),
             left(case p_income_type when 'dividend' then 'Dividend: ' else 'Interest: ' end || v_holding.name, 200)),
    p_idempotency_key,
    (select id from public.categories
     where slug = case p_income_type when 'dividend' then 'dividends' else 'interest_earned' end)
  );
  insert into public.investment_transactions (workspace_id, holding_id, kind, journal_id, units_micro, amount_paise,
                                              effective_date, created_by)
  values (p_workspace_id, p_holding_id, 'income', v_journal, 0, p_amount_paise, p_effective_date, v_actor);
  return v_journal;
end;
$$;

-- Units only (bonus issue, split, correction). Posts nothing. Owners and admins.
create function public.adjust_holding(
  p_workspace_id uuid,
  p_holding_id uuid,
  p_units_change_micro bigint,
  p_effective_date date,
  p_reason text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_pos record;
  v_id uuid;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'idempotency key must be 8 to 100 characters' using errcode = '22023';
  end if;
  select id into v_id from public.investment_transactions
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    return v_id;
  end if;
  perform private.active_holding(p_workspace_id, p_holding_id);
  if v_reason is null or char_length(v_reason) > 200 then
    raise exception 'a reason of up to 200 characters is required' using errcode = '22023';
  end if;
  if p_units_change_micro is null or p_units_change_micro = 0
     or abs(p_units_change_micro) > 1000000000000000000 then
    raise exception 'the change in units must not be zero' using errcode = '22023';
  end if;
  if p_effective_date is null or p_effective_date > current_date + 1 then
    raise exception 'effective date is missing or in the future' using errcode = '22023';
  end if;
  select * into v_pos from private.holding_position(p_holding_id);
  if v_pos.units_micro + p_units_change_micro < 0 then
    raise exception 'that would leave fewer than zero units' using errcode = '22023';
  end if;
  if v_pos.units_micro + p_units_change_micro = 0 and v_pos.cost_paise <> 0 then
    raise exception 'sell the units instead; a holding with a cost cannot be adjusted to zero units' using errcode = '22023';
  end if;

  insert into public.investment_transactions (workspace_id, holding_id, kind, units_micro, amount_paise, reason,
                                              effective_date, idempotency_key, created_by)
  values (p_workspace_id, p_holding_id, 'adjustment', p_units_change_micro, 0, v_reason,
          p_effective_date, p_idempotency_key, v_actor)
  returning id into v_id;
  perform private.write_audit_log(p_workspace_id, v_actor, 'holding.adjusted', 'investment_holding', p_holding_id,
    jsonb_build_object('units_change_micro', p_units_change_micro));
  return v_id;
end;
$$;

-- Memo market value (Q1 (a)); posts nothing. Any member.
create function public.add_valuation(
  p_workspace_id uuid,
  p_holding_id uuid,
  p_valued_on date,
  p_value_paise bigint,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin', 'member']::public.workspace_role[]);
  v_id uuid;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'idempotency key must be 8 to 100 characters' using errcode = '22023';
  end if;
  select id into v_id from public.investment_valuations
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    return v_id;
  end if;
  perform private.active_holding(p_workspace_id, p_holding_id);
  if p_valued_on is null or p_valued_on > current_date + 1 or p_valued_on < date '1900-01-01' then
    raise exception 'the valuation date is missing or in the future' using errcode = '22023';
  end if;
  if p_value_paise is null or p_value_paise < 0 or p_value_paise > 1000000000000000 then
    raise exception 'the value must be between zero and 1000000000000000 paise' using errcode = '22023';
  end if;
  insert into public.investment_valuations (workspace_id, holding_id, valued_on, value_paise, created_by, idempotency_key)
  values (p_workspace_id, p_holding_id, p_valued_on, p_value_paise, v_actor, p_idempotency_key)
  returning id into v_id;
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Holdings report (SECURITY INVOKER)
-- -----------------------------------------------------------------------------
create function public.holding_positions(p_workspace_id uuid)
returns table (
  holding_id uuid, account_id uuid, name text, asset_class public.investment_asset_class,
  status public.account_status, units_micro text, cost_paise text, first_bought_on date,
  realized_paise text, income_paise text, valuation_paise text, valued_on date
)
language sql
stable
security invoker
set search_path = ''
as $$
  with live as (
    select t.*, j.status as journal_status
    from public.investment_transactions t
    left join public.journal_entries j on j.id = t.journal_id
    where t.workspace_id = p_workspace_id and (t.journal_id is null or j.status = 'posted')
  ),
  pos as (
    select holding_id,
      sum(case kind when 'buy' then units_micro when 'sell' then -units_micro
                    when 'adjustment' then units_micro else 0 end) as units,
      sum(case kind when 'buy' then amount_paise when 'sell' then -amount_paise else 0 end) as cost,
      min(effective_date) filter (where kind = 'buy') as first_buy,
      sum(case kind when 'income' then amount_paise else 0 end) as income
    from live group by holding_id
  ),
  realized as (
    select t.holding_id,
      sum(case l.nominal when 'investment_gain' then l.amount_paise else -l.amount_paise end) as amount
    from live t
    join public.ledger_entries l on l.journal_id = t.journal_id
    where t.kind = 'sell' and l.nominal in ('investment_gain', 'investment_loss')
    group by t.holding_id
  ),
  latest as (
    select distinct on (v.holding_id) v.holding_id, v.value_paise, v.valued_on
    from public.investment_valuations v
    where v.workspace_id = p_workspace_id
    order by v.holding_id, v.valued_on desc, v.created_at desc
  )
  select h.id, h.account_id, h.name, h.asset_class, h.status,
         coalesce(p.units, 0)::text, coalesce(p.cost, 0)::text, p.first_buy,
         coalesce(r.amount, 0)::text, coalesce(p.income, 0)::text,
         lv.value_paise::text, lv.valued_on
  from public.investment_holdings h
  left join pos p on p.holding_id = h.id
  left join realized r on r.holding_id = h.id
  left join latest lv on lv.holding_id = h.id
  where h.workspace_id = p_workspace_id
  order by h.status, h.name;
$$;

-- -----------------------------------------------------------------------------
-- Analytics (SECURITY INVOKER; Q4 (a))
-- -----------------------------------------------------------------------------
create function private.check_range(p_from date, p_to date)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 36600 then
    raise exception 'choose a start date on or before the end date' using errcode = '22023';
  end if;
end;
$$;

-- Income, expense and realized investment gain per bucket, empty buckets included.
create function public.analytics_flows(p_workspace_id uuid, p_from date, p_to date, p_bucket text)
returns table (bucket_start date, income_paise text, expense_paise text, investment_gain_paise text)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_step interval;
begin
  perform private.check_range(p_from, p_to);
  v_step := case p_bucket when 'day' then interval '1 day' when 'week' then interval '1 week'
                          when 'month' then interval '1 month' when 'year' then interval '1 year' end;
  if v_step is null then
    raise exception 'group by day, week, month or year' using errcode = '22023';
  end if;
  if (select count(*) from generate_series(date_trunc(p_bucket, p_from::timestamp),
                                           date_trunc(p_bucket, p_to::timestamp), v_step)) > 400 then
    raise exception 'too many groups; choose a coarser grouping or a shorter range' using errcode = '22023';
  end if;

  return query
  with buckets as (
    select g::date as b
    from generate_series(date_trunc(p_bucket, p_from::timestamp), date_trunc(p_bucket, p_to::timestamp), v_step) g
  ),
  lines as (
    select date_trunc(p_bucket, j.effective_date::timestamp)::date as b,
      case when l.nominal = 'income' then case l.side when 'credit' then l.amount_paise else -l.amount_paise end else 0 end as inc,
      case when l.nominal = 'expense' then case l.side when 'debit' then l.amount_paise else -l.amount_paise end else 0 end as exp,
      case when l.nominal in ('investment_gain', 'investment_loss')
           then case l.side when 'credit' then l.amount_paise else -l.amount_paise end else 0 end as gain
    from public.journal_entries j
    join public.ledger_entries l on l.journal_id = j.id
    where j.workspace_id = p_workspace_id
      and j.effective_date between p_from and p_to
      and l.nominal in ('income', 'expense', 'investment_gain', 'investment_loss')
  )
  select bk.b,
         coalesce(sum(x.inc), 0)::text, coalesce(sum(x.exp), 0)::text, coalesce(sum(x.gain), 0)::text
  from buckets bk
  left join lines x on x.b = bk.b
  group by bk.b
  order by bk.b;
end;
$$;

-- Net income and expense per category (null = uncategorised). Flat; the app
-- rolls subcategories into their parents.
create function public.analytics_by_category(p_workspace_id uuid, p_from date, p_to date)
returns table (kind text, category_id uuid, amount_paise text)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform private.check_range(p_from, p_to);
  return query
  select l.nominal::text, l.category_id,
         sum(case
               when l.nominal = 'income' then case l.side when 'credit' then l.amount_paise else -l.amount_paise end
               else case l.side when 'debit' then l.amount_paise else -l.amount_paise end
             end)::text
  from public.journal_entries j
  join public.ledger_entries l on l.journal_id = j.id
  where j.workspace_id = p_workspace_id
    and j.effective_date between p_from and p_to
    and l.nominal in ('income', 'expense')
  group by l.nominal, l.category_id
  order by 1, 3 desc;
end;
$$;

-- Each income or expense line is attributed to the first account line on the
-- other side of its journal (the account paid from or into). Null = none
-- (for example a split expense another member paid).
create function public.analytics_by_account(p_workspace_id uuid, p_from date, p_to date)
returns table (account_id uuid, income_paise text, expense_paise text)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform private.check_range(p_from, p_to);
  return query
  select a.account_id,
         coalesce(sum(case when l.nominal = 'income'
                           then case l.side when 'credit' then l.amount_paise else -l.amount_paise end end), 0)::text,
         coalesce(sum(case when l.nominal = 'expense'
                           then case l.side when 'debit' then l.amount_paise else -l.amount_paise end end), 0)::text
  from public.journal_entries j
  join public.ledger_entries l on l.journal_id = j.id
  left join lateral (
    select o.account_id from public.ledger_entries o
    where o.journal_id = l.journal_id and o.account_id is not null and o.side <> l.side
    order by o.line_no
    limit 1
  ) a on true
  where j.workspace_id = p_workspace_id
    and j.effective_date between p_from and p_to
    and l.nominal in ('income', 'expense')
  group by a.account_id;
end;
$$;

-- Month-end positions from the ledger (at cost), with market value where a
-- valuation is at least as recent as the holding's last movement.
create function public.net_worth_series(p_workspace_id uuid, p_from date, p_to date)
returns table (
  month_end date, bank_paise text, cash_paise text, investments_paise text, other_assets_paise text,
  liabilities_paise text, net_worth_paise text, investments_market_paise text, net_worth_market_paise text
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform private.check_range(p_from, p_to);
  if (select count(*) from generate_series(date_trunc('month', p_from::timestamp),
                                           date_trunc('month', p_to::timestamp), interval '1 month')) > 240 then
    raise exception 'choose at most 20 years' using errcode = '22023';
  end if;

  return query
  with months as (
    select least((g + interval '1 month' - interval '1 day')::date, p_to) as d
    from generate_series(date_trunc('month', p_from::timestamp), date_trunc('month', p_to::timestamp),
                         interval '1 month') g
  ),
  bal as (
    select m.d, a.type,
           sum(case l.side when 'debit' then l.amount_paise else -l.amount_paise end) as signed
    from months m
    join public.journal_entries j on j.workspace_id = p_workspace_id and j.effective_date <= m.d
    join public.ledger_entries l on l.journal_id = j.id and l.account_id is not null
    join public.accounts a on a.id = l.account_id
    group by m.d, a.type
  ),
  tagged as (
    -- Each holding's tagged journals and their reversals, with unit effects.
    select t.holding_id, h.account_id, j.id as journal_id, j.effective_date,
           case t.kind when 'buy' then t.units_micro when 'sell' then -t.units_micro else 0 end as units
    from public.investment_transactions t
    join public.investment_holdings h on h.id = t.holding_id
    join public.journal_entries j on j.id = t.journal_id
    where t.workspace_id = p_workspace_id and t.kind in ('buy', 'sell')
    union all
    select t.holding_id, h.account_id, r.id, r.effective_date,
           case t.kind when 'buy' then -t.units_micro else t.units_micro end
    from public.investment_transactions t
    join public.investment_holdings h on h.id = t.holding_id
    join public.journal_entries r on r.reversal_of = t.journal_id
    where t.workspace_id = p_workspace_id and t.kind in ('buy', 'sell')
  ),
  holding_at as (
    select m.d, hh.id as holding_id,
      coalesce((select sum(case l.side when 'debit' then l.amount_paise else -l.amount_paise end)
                from tagged tg join public.ledger_entries l
                  on l.journal_id = tg.journal_id and l.account_id = tg.account_id
                where tg.holding_id = hh.id and tg.effective_date <= m.d), 0) as cost,
      coalesce((select sum(tg.units) from tagged tg where tg.holding_id = hh.id and tg.effective_date <= m.d), 0)
        + coalesce((select sum(t.units_micro) from public.investment_transactions t
                    where t.holding_id = hh.id and t.kind = 'adjustment' and t.effective_date <= m.d), 0) as units,
      greatest(
        (select max(tg.effective_date) from tagged tg where tg.holding_id = hh.id and tg.effective_date <= m.d),
        (select max(t.effective_date) from public.investment_transactions t
         where t.holding_id = hh.id and t.kind = 'adjustment' and t.effective_date <= m.d)
      ) as last_move,
      (select v.value_paise from public.investment_valuations v
       where v.holding_id = hh.id and v.valued_on <= m.d
       order by v.valued_on desc, v.created_at desc limit 1) as value,
      (select v.valued_on from public.investment_valuations v
       where v.holding_id = hh.id and v.valued_on <= m.d
       order by v.valued_on desc, v.created_at desc limit 1) as valued_on
    from months m
    cross join public.investment_holdings hh
    where hh.workspace_id = p_workspace_id
  ),
  market_delta as (
    select d,
      sum(case when units <> 0 and value is not null and (last_move is null or valued_on >= last_move)
               then value - cost
               when units = 0 then -cost
               else 0 end) as delta
    from holding_at
    group by d
  ),
  totals as (
    select m.d,
      coalesce(sum(b.signed) filter (where b.type = 'bank'), 0) as bank,
      coalesce(sum(b.signed) filter (where b.type = 'cash'), 0) as cash,
      coalesce(sum(b.signed) filter (where b.type = 'investment'), 0) as inv,
      coalesce(sum(b.signed) filter (where b.type = 'other_asset'), 0) as other,
      coalesce(-sum(b.signed) filter (where b.type in ('credit_card', 'loan', 'other_liability')), 0) as liab
    from months m
    left join bal b on b.d = m.d
    group by m.d
  )
  select t.d, t.bank::text, t.cash::text, t.inv::text, t.other::text, t.liab::text,
         (t.bank + t.cash + t.inv + t.other - t.liab)::text,
         (t.inv + coalesce(md.delta, 0))::text,
         (t.bank + t.cash + t.inv + coalesce(md.delta, 0) + t.other - t.liab)::text
  from totals t
  left join market_delta md on md.d = t.d
  order by t.d;
end;
$$;

-- -----------------------------------------------------------------------------
-- RLS, realtime, grants
-- -----------------------------------------------------------------------------
alter table public.investment_holdings enable row level security;
alter table public.investment_transactions enable row level security;
alter table public.investment_valuations enable row level security;

create policy "Active members read holdings"
  on public.investment_holdings for select to authenticated
  using ((select private.is_active_member(workspace_id)));
create policy "Active members read holding entries"
  on public.investment_transactions for select to authenticated
  using ((select private.is_active_member(workspace_id)));
create policy "Active members read valuations"
  on public.investment_valuations for select to authenticated
  using ((select private.is_active_member(workspace_id)));

create trigger investment_holdings_notify after insert or update on public.investment_holdings
  for each row execute function private.notify_workspace_change();
create trigger investment_transactions_notify after insert on public.investment_transactions
  for each row execute function private.notify_workspace_change();
create trigger investment_valuations_notify after insert on public.investment_valuations
  for each row execute function private.notify_workspace_change();

revoke all on table public.investment_holdings, public.investment_transactions, public.investment_valuations
  from public, anon, authenticated;
grant select on table public.investment_holdings, public.investment_transactions, public.investment_valuations
  to authenticated;

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_active_member(uuid) to authenticated;
grant execute on function private.has_workspace_role(uuid, public.workspace_role[]) to authenticated;
grant execute on function private.workspace_topic_allowed(text) to authenticated;
-- SECURITY INVOKER analytics call this range check as the caller.
grant execute on function private.check_range(date, date) to authenticated;

revoke all on function
  public.create_holding(uuid, uuid, text, public.investment_asset_class, text),
  public.update_holding(uuid, uuid, text, public.investment_asset_class),
  public.archive_holding(uuid, uuid),
  public.buy_holding(uuid, uuid, uuid, bigint, bigint, bigint, date, text, text),
  public.sell_holding(uuid, uuid, uuid, bigint, bigint, date, text, text),
  public.record_holding_income(uuid, uuid, uuid, bigint, text, date, text, text),
  public.adjust_holding(uuid, uuid, bigint, date, text, text),
  public.add_valuation(uuid, uuid, date, bigint, text),
  public.holding_positions(uuid),
  public.analytics_flows(uuid, date, date, text),
  public.analytics_by_category(uuid, date, date),
  public.analytics_by_account(uuid, date, date),
  public.net_worth_series(uuid, date, date)
  from public, anon, authenticated;

grant execute on function
  public.create_holding(uuid, uuid, text, public.investment_asset_class, text),
  public.update_holding(uuid, uuid, text, public.investment_asset_class),
  public.archive_holding(uuid, uuid),
  public.buy_holding(uuid, uuid, uuid, bigint, bigint, bigint, date, text, text),
  public.sell_holding(uuid, uuid, uuid, bigint, bigint, date, text, text),
  public.record_holding_income(uuid, uuid, uuid, bigint, text, date, text, text),
  public.adjust_holding(uuid, uuid, bigint, date, text, text),
  public.add_valuation(uuid, uuid, date, bigint, text),
  public.holding_positions(uuid),
  public.analytics_flows(uuid, date, date, text),
  public.analytics_by_category(uuid, date, date),
  public.analytics_by_account(uuid, date, date),
  public.net_worth_series(uuid, date, date)
  to authenticated;
