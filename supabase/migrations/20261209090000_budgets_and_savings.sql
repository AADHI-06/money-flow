-- =============================================================================
-- Phase 6 (ADR 0007): budgets and savings goals.
--
--   Budgets are plans. They post nothing; spending is derived from `expense`
--   ledger lines by budget_progress (SECURITY INVOKER, RLS applies), so
--   transfers, contributions, card bill payments, loan principal, investment
--   purchases, money paid for a shared space and settlements never count.
--   Q1 (a): a reversed journal and its reversal both drop out of budgets.
--   Q2 (a): no rollover.
--
--   A savings goal tags journals to a goal (Q3 (a)):
--     deposit from an account in the same workspace, event 'transfer':
--       Dr goal's savings account / Cr funding account
--     deposit from the caller's Personal account into a shared goal (Q4 (a)):
--       the Phase 4 linked contribution into the goal's savings account
--     withdrawal, event 'transfer':
--       Dr destination account / Cr goal's savings account
--   Progress = deposits - withdrawals on journals still posted. A deposit
--   cannot be reversed once that would leave a goal below zero.
--   Q5 (a): owners and admins manage; every member deposits and withdraws.
-- =============================================================================

create type public.budget_period as enum ('monthly', 'custom');
create type public.budget_status as enum ('active', 'archived');
create type public.goal_status as enum ('active', 'completed', 'archived');
create type public.goal_movement as enum ('deposit', 'withdrawal');

-- -----------------------------------------------------------------------------
-- Budgets
-- -----------------------------------------------------------------------------
create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  name text not null
    constraint budgets_name_valid check (char_length(name) between 1 and 80 and name = btrim(name)),
  period public.budget_period not null,
  starts_on date not null,
  ends_on date,
  overall_limit_paise bigint
    constraint budgets_overall_limit_range
    check (overall_limit_paise is null or overall_limit_paise between 1 and 1000000000000000),
  warn_at_percent smallint not null default 80
    constraint budgets_warn_range check (warn_at_percent between 1 and 100),
  status public.budget_status not null default 'active',
  archived_at timestamptz,
  created_by uuid not null,
  idempotency_key text not null
    constraint budgets_idempotency_key_length check (char_length(idempotency_key) between 8 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint budgets_workspace_id_id_key unique (workspace_id, id),
  constraint budgets_idempotency_unique unique (workspace_id, idempotency_key),
  constraint budgets_period_dates check (
    case period
      when 'monthly' then ends_on is null and extract(day from starts_on) = 1
      else ends_on is not null and ends_on >= starts_on and ends_on - starts_on <= 3660
    end
  ),
  constraint budgets_archived_at_matches_status check ((status = 'archived') = (archived_at is not null))
);

comment on table public.budgets is
  'Spending plans (ADR 0007). Configuration only; spending is derived from expense ledger lines.';

create index budgets_workspace_idx on public.budgets (workspace_id, status);

create table public.budget_categories (
  budget_id uuid not null,
  workspace_id uuid not null,
  category_id uuid not null references public.categories (id) on delete restrict,
  limit_paise bigint not null
    constraint budget_categories_limit_range check (limit_paise between 1 and 1000000000000000),
  primary key (budget_id, category_id),
  constraint budget_categories_budget_fkey
    foreign key (workspace_id, budget_id) references public.budgets (workspace_id, id)
);

create index budget_categories_workspace_idx on public.budget_categories (workspace_id);

-- A limit must name an expense category usable in the budget's workspace.
create function private.validate_budget_category()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_category public.categories%rowtype;
begin
  select * into v_category from public.categories where id = new.category_id;
  if not found or v_category.kind <> 'expense'
     or (v_category.workspace_id is not null and v_category.workspace_id <> new.workspace_id) then
    raise exception 'budget categories must be expense categories of this workspace' using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger budget_categories_validate before insert or update on public.budget_categories
  for each row execute function private.validate_budget_category();

-- -----------------------------------------------------------------------------
-- Savings goals
-- -----------------------------------------------------------------------------
create table public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  name text not null
    constraint savings_goals_name_valid check (char_length(name) between 1 and 80 and name = btrim(name)),
  target_paise bigint not null
    constraint savings_goals_target_range check (target_paise between 1 and 1000000000000000),
  target_date date,
  account_id uuid not null,
  status public.goal_status not null default 'active',
  completed_at timestamptz,
  archived_at timestamptz,
  created_by uuid not null,
  idempotency_key text not null
    constraint savings_goals_idempotency_key_length check (char_length(idempotency_key) between 8 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint savings_goals_workspace_id_id_key unique (workspace_id, id),
  constraint savings_goals_idempotency_unique unique (workspace_id, idempotency_key),
  constraint savings_goals_account_fkey
    foreign key (workspace_id, account_id) references public.accounts (workspace_id, id),
  constraint savings_goals_completed_at check (status <> 'completed' or completed_at is not null),
  constraint savings_goals_archived_at_matches_status check ((status = 'archived') = (archived_at is not null))
);

comment on table public.savings_goals is
  'Savings goals (ADR 0007 §3). Progress is derived from savings_contributions on posted journals.';

create index savings_goals_workspace_idx on public.savings_goals (workspace_id, status);
create index savings_goals_account_idx on public.savings_goals (account_id);

create table public.savings_contributions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  goal_id uuid not null,
  journal_id uuid not null,
  member_id uuid not null,
  kind public.goal_movement not null,
  amount_paise bigint not null
    constraint savings_contributions_amount_range check (amount_paise between 1 and 1000000000000000),
  created_at timestamptz not null default now(),
  constraint savings_contributions_journal_unique unique (journal_id),
  constraint savings_contributions_goal_fkey
    foreign key (workspace_id, goal_id) references public.savings_goals (workspace_id, id),
  constraint savings_contributions_journal_fkey
    foreign key (workspace_id, journal_id) references public.journal_entries (workspace_id, id)
);

comment on table public.savings_contributions is
  'Deposits to and withdrawals from a goal. Append-only; a reversed journal drops out of progress.';

create index savings_contributions_goal_idx on public.savings_contributions (goal_id);

-- Tagged journals are transfers (or, for deposits, a shared contribution) and
-- never reversals; the member must be (or have been) in the workspace.
create function private.validate_savings_contribution()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.journal_event_type;
begin
  select event_type into v_event from public.journal_entries where id = new.journal_id;
  if v_event is distinct from 'transfer'
     and not (v_event = 'contribution' and new.kind = 'deposit') then
    raise exception 'goal movements must be transfers or contributions' using errcode = '22023';
  end if;
  if not exists (select 1 from public.workspace_members
                 where workspace_id = new.workspace_id and user_id = new.member_id) then
    raise exception 'the member must be a member of this workspace' using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger savings_contributions_validate before insert on public.savings_contributions
  for each row execute function private.validate_savings_contribution();

create function private.prevent_savings_contribution_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'goal movements are append-only; reverse the transaction instead' using errcode = '42501';
end;
$$;

create trigger savings_contributions_immutable before update or delete on public.savings_contributions
  for each row execute function private.prevent_savings_contribution_mutation();

-- What a goal holds: deposits minus withdrawals on journals still posted.
create function private.goal_saved(p_goal_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(case sc.kind when 'deposit' then sc.amount_paise else -sc.amount_paise end), 0)::bigint
  from public.savings_contributions sc
  join public.journal_entries j on j.id = sc.journal_id
  where sc.goal_id = p_goal_id and j.status = 'posted';
$$;

-- Reversing a deposit must not leave its goal below zero (withdraw first, or
-- reverse the withdrawal). Covers every reversal path.
create function private.check_goal_after_reversal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_goal uuid;
begin
  select goal_id into v_goal from public.savings_contributions
  where journal_id = new.id and kind = 'deposit';
  if v_goal is null then
    return null;
  end if;
  perform 1 from public.savings_goals where id = v_goal for update;
  if private.goal_saved(v_goal) < 0 then
    raise exception 'this deposit has been withdrawn from the goal; reverse the withdrawal first'
      using errcode = '22023';
  end if;
  return null;
end;
$$;

create trigger journal_entries_goal_reversal
  after update of status on public.journal_entries
  for each row when (old.status = 'posted' and new.status = 'reversed')
  execute function private.check_goal_after_reversal();

-- -----------------------------------------------------------------------------
-- Budget RPCs (owners and admins; Personal owner)
-- -----------------------------------------------------------------------------
-- p_categories: [{ "category_id": uuid, "limit_paise": "<integer>" }], at most 50.
-- Categories already on the budget may stay even if since archived.
create function private.save_budget_categories(
  p_workspace_id uuid,
  p_budget_id uuid,
  p_categories jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_category uuid;
  v_limit bigint;
  v_kept uuid[];
  v_count integer := 0;
begin
  if p_categories is null then
    p_categories := '[]'::jsonb;
  end if;
  if jsonb_typeof(p_categories) <> 'array' or jsonb_array_length(p_categories) > 50 then
    raise exception 'a budget can have at most 50 category limits' using errcode = '22023';
  end if;

  select coalesce(array_agg(category_id), '{}') into v_kept
  from public.budget_categories where budget_id = p_budget_id;
  delete from public.budget_categories where budget_id = p_budget_id;

  for v_item in select value from jsonb_array_elements(p_categories) loop
    if coalesce(v_item ->> 'limit_paise', '') !~ '^[0-9]{1,16}$' then
      raise exception 'each category limit must be a whole number of paise' using errcode = '22023';
    end if;
    v_limit := (v_item ->> 'limit_paise')::bigint;
    perform private.assert_amount(v_limit, 'category limit');
    v_category := (v_item ->> 'category_id')::uuid;
    if not (v_category = any (v_kept)) and not exists (
      select 1 from public.categories where id = v_category and status = 'active'
    ) then
      raise exception 'category is archived' using errcode = '22023';
    end if;
    begin
      insert into public.budget_categories (budget_id, workspace_id, category_id, limit_paise)
      values (p_budget_id, p_workspace_id, v_category, v_limit);
    exception when unique_violation then
      raise exception 'each category can appear only once in a budget' using errcode = '22023';
    end;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create function public.create_budget(
  p_workspace_id uuid,
  p_name text,
  p_period public.budget_period,
  p_starts_on date,
  p_ends_on date,
  p_overall_limit_paise bigint,
  p_warn_at_percent integer,
  p_categories jsonb,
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
  v_count integer;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'idempotency key must be 8 to 100 characters' using errcode = '22023';
  end if;
  select id into v_id from public.budgets
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    return v_id;
  end if;

  if char_length(v_name) not between 1 and 80 then
    raise exception 'budget name must be 1 to 80 characters' using errcode = '22023';
  end if;
  if p_period = 'monthly' and (p_starts_on is null or extract(day from p_starts_on) <> 1 or p_ends_on is not null) then
    raise exception 'a monthly budget starts on the first day of a month and has no end date' using errcode = '22023';
  end if;
  if p_period = 'custom' and (p_starts_on is null or p_ends_on is null or p_ends_on < p_starts_on
                              or p_ends_on - p_starts_on > 3660) then
    raise exception 'a custom budget needs a start and end date, at most 10 years apart' using errcode = '22023';
  end if;
  if p_overall_limit_paise is not null then
    perform private.assert_amount(p_overall_limit_paise, 'overall limit');
  end if;
  if p_warn_at_percent is null or p_warn_at_percent not between 1 and 100 then
    raise exception 'the warning threshold must be between 1 and 100 percent' using errcode = '22023';
  end if;

  insert into public.budgets (workspace_id, name, period, starts_on, ends_on, overall_limit_paise,
                              warn_at_percent, created_by, idempotency_key)
  values (p_workspace_id, v_name, p_period, p_starts_on, p_ends_on, p_overall_limit_paise,
          p_warn_at_percent, v_actor, p_idempotency_key)
  returning id into v_id;

  v_count := private.save_budget_categories(p_workspace_id, v_id, p_categories);
  if v_count = 0 and p_overall_limit_paise is null then
    raise exception 'a budget needs an overall limit or at least one category limit' using errcode = '22023';
  end if;

  perform private.write_audit_log(p_workspace_id, v_actor, 'budget.created', 'budget', v_id,
    jsonb_build_object('period', p_period, 'categories', v_count, 'overall', p_overall_limit_paise is not null));
  return v_id;
end;
$$;

-- Name, limits, threshold and categories. New limits apply to every period.
create function public.update_budget(
  p_workspace_id uuid,
  p_budget_id uuid,
  p_name text,
  p_overall_limit_paise bigint,
  p_warn_at_percent integer,
  p_categories jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_name text := btrim(coalesce(p_name, ''));
  v_budget public.budgets%rowtype;
  v_count integer;
begin
  select * into v_budget from public.budgets
  where id = p_budget_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'budget not found in this workspace' using errcode = '22023';
  end if;
  if v_budget.status <> 'active' then
    raise exception 'this budget is archived' using errcode = '22023';
  end if;
  if char_length(v_name) not between 1 and 80 then
    raise exception 'budget name must be 1 to 80 characters' using errcode = '22023';
  end if;
  if p_overall_limit_paise is not null then
    perform private.assert_amount(p_overall_limit_paise, 'overall limit');
  end if;
  if p_warn_at_percent is null or p_warn_at_percent not between 1 and 100 then
    raise exception 'the warning threshold must be between 1 and 100 percent' using errcode = '22023';
  end if;

  update public.budgets
  set name = v_name, overall_limit_paise = p_overall_limit_paise, warn_at_percent = p_warn_at_percent,
      updated_at = now()
  where id = p_budget_id;

  v_count := private.save_budget_categories(p_workspace_id, p_budget_id, p_categories);
  if v_count = 0 and p_overall_limit_paise is null then
    raise exception 'a budget needs an overall limit or at least one category limit' using errcode = '22023';
  end if;

  perform private.write_audit_log(p_workspace_id, v_actor, 'budget.updated', 'budget', p_budget_id,
    jsonb_build_object('categories', v_count, 'overall', p_overall_limit_paise is not null));
end;
$$;

create function public.archive_budget(p_workspace_id uuid, p_budget_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_budget public.budgets%rowtype;
begin
  select * into v_budget from public.budgets
  where id = p_budget_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'budget not found in this workspace' using errcode = '22023';
  end if;
  if v_budget.status = 'archived' then
    return; -- idempotent retry
  end if;
  update public.budgets set status = 'archived', archived_at = now(), updated_at = now()
  where id = p_budget_id;
  perform private.write_audit_log(p_workspace_id, v_actor, 'budget.archived', 'budget', p_budget_id, '{}'::jsonb);
end;
$$;

-- Budget progress for the period containing p_on (monthly) or the budget's
-- own range (custom). One overall row (category_id null; limit null when the
-- budget has no overall limit) plus one row per category limit. Without
-- p_budget_id: every active budget of the workspace. RLS applies.
--   used        = expense debits - credits (refunds reduce it), excluding
--                 reversed journals and reversals (Q1 (a))
--   utilization = basis points, floor, capped at 1,000,000 (10,000%)
--   state       = over (> limit) | warning (>= threshold) | under
create function public.budget_progress(
  p_workspace_id uuid,
  p_on date default current_date,
  p_budget_id uuid default null
)
returns table (
  budget_id uuid,
  period_start date,
  period_end date,
  category_id uuid,
  limit_paise text,
  used_paise text,
  remaining_paise text,
  utilization_bp integer,
  state text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with b as (
    select bu.*,
           case bu.period when 'monthly' then date_trunc('month', p_on)::date else bu.starts_on end as ps,
           case bu.period when 'monthly' then (date_trunc('month', p_on) + interval '1 month - 1 day')::date
                          else bu.ends_on end as pe
    from public.budgets bu
    where bu.workspace_id = p_workspace_id
      and (case when p_budget_id is null then bu.status = 'active' else bu.id = p_budget_id end)
  ), spend as (
    select b.id as budget_id, l.category_id, c.parent_id,
           case l.side when 'debit' then l.amount_paise else -l.amount_paise end as amt
    from b
    join public.journal_entries j
      on j.workspace_id = b.workspace_id and j.effective_date between b.ps and b.pe
     and j.status = 'posted' and j.event_type <> 'reversal'
    join public.ledger_entries l on l.journal_id = j.id and l.nominal = 'expense'
    left join public.categories c on c.id = l.category_id
  ), limits as (
    select b.id, b.ps, b.pe, null::uuid as category_id, b.overall_limit_paise as lim, b.warn_at_percent,
           (select coalesce(sum(s.amt), 0) from spend s where s.budget_id = b.id) as used
    from b
    union all
    select b.id, b.ps, b.pe, bc.category_id, bc.limit_paise, b.warn_at_percent,
           (select coalesce(sum(s.amt), 0) from spend s
            where s.budget_id = b.id and bc.category_id in (s.category_id, s.parent_id))
    from b join public.budget_categories bc on bc.budget_id = b.id
  )
  select r.id, r.ps, r.pe, r.category_id,
         r.lim::text,
         r.used::text,
         (r.lim - r.used)::text,
         case when r.lim is null then null
              when r.used <= 0 then 0
              else least(floor(r.used * 10000 / r.lim), 1000000)::integer end,
         case when r.lim is null then null
              when r.used > r.lim then 'over'
              when r.used * 100 >= r.lim * r.warn_at_percent then 'warning'
              else 'under' end
  from limits r
  order by r.id, r.category_id nulls first;
$$;

-- -----------------------------------------------------------------------------
-- Goal RPCs
-- -----------------------------------------------------------------------------
create function public.create_goal(
  p_workspace_id uuid,
  p_name text,
  p_target_paise bigint,
  p_target_date date,
  p_account_id uuid,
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
  select id into v_id from public.savings_goals
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    return v_id;
  end if;

  if char_length(v_name) not between 1 and 80 then
    raise exception 'goal name must be 1 to 80 characters' using errcode = '22023';
  end if;
  perform private.assert_amount(p_target_paise, 'target');
  if p_target_date is not null and p_target_date > current_date + 36600 then
    raise exception 'the target date is too far in the future' using errcode = '22023';
  end if;
  perform private.posting_account(p_workspace_id, p_account_id, private.funding_types(), 'savings');

  insert into public.savings_goals (workspace_id, name, target_paise, target_date, account_id,
                                    created_by, idempotency_key)
  values (p_workspace_id, v_name, p_target_paise, p_target_date, p_account_id, v_actor, p_idempotency_key)
  returning id into v_id;

  perform private.write_audit_log(p_workspace_id, v_actor, 'goal.created', 'savings_goal', v_id,
    jsonb_build_object('target_date', p_target_date is not null));
  return v_id;
end;
$$;

create function public.update_goal(
  p_workspace_id uuid,
  p_goal_id uuid,
  p_name text,
  p_target_paise bigint,
  p_target_date date
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_name text := btrim(coalesce(p_name, ''));
  v_goal public.savings_goals%rowtype;
begin
  select * into v_goal from public.savings_goals
  where id = p_goal_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'goal not found in this workspace' using errcode = '22023';
  end if;
  if v_goal.status <> 'active' then
    raise exception 'only an active goal can be changed' using errcode = '22023';
  end if;
  if char_length(v_name) not between 1 and 80 then
    raise exception 'goal name must be 1 to 80 characters' using errcode = '22023';
  end if;
  perform private.assert_amount(p_target_paise, 'target');
  if p_target_date is not null and p_target_date > current_date + 36600 then
    raise exception 'the target date is too far in the future' using errcode = '22023';
  end if;

  update public.savings_goals
  set name = v_name, target_paise = p_target_paise, target_date = p_target_date, updated_at = now()
  where id = p_goal_id;
  perform private.write_audit_log(p_workspace_id, v_actor, 'goal.updated', 'savings_goal', p_goal_id, '{}'::jsonb);
end;
$$;

-- p_status: 'completed' (from active) or 'archived' (from active or completed).
create function public.set_goal_status(
  p_workspace_id uuid,
  p_goal_id uuid,
  p_status public.goal_status
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_goal public.savings_goals%rowtype;
begin
  select * into v_goal from public.savings_goals
  where id = p_goal_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'goal not found in this workspace' using errcode = '22023';
  end if;
  if v_goal.status = p_status then
    return; -- idempotent retry
  end if;
  if p_status = 'completed' and v_goal.status = 'active' then
    update public.savings_goals set status = 'completed', completed_at = now(), updated_at = now()
    where id = p_goal_id;
  elsif p_status = 'archived' then
    update public.savings_goals set status = 'archived', archived_at = now(), updated_at = now()
    where id = p_goal_id;
  else
    raise exception 'a goal can only be completed or archived' using errcode = '22023';
  end if;
  perform private.write_audit_log(p_workspace_id, v_actor, 'goal.' || p_status::text, 'savings_goal',
    p_goal_id, jsonb_build_object('saved_paise', private.goal_saved(p_goal_id)::text));
end;
$$;

-- A deposit comes from exactly one of:
--   p_from_account_id      an account in the goal's workspace (a transfer), or
--   p_personal_account_id  the caller's own Personal account, for a shared
--                          goal only (a linked contribution, ADR 0005).
-- Returns the journal in the goal's workspace.
create function public.deposit_to_goal(
  p_workspace_id uuid,
  p_goal_id uuid,
  p_amount_paise bigint,
  p_effective_date date,
  p_note text,
  p_idempotency_key text,
  p_from_account_id uuid default null,
  p_personal_account_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin', 'member']::public.workspace_role[]);
  v_goal public.savings_goals%rowtype;
  v_existing public.journal_entries%rowtype;
  v_description text;
  v_journal uuid;
begin
  perform private.assert_amount(p_amount_paise);
  select * into v_goal from public.savings_goals
  where id = p_goal_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'goal not found in this workspace' using errcode = '22023';
  end if;

  -- Idempotent retry returns the original deposit unchanged.
  select * into v_existing from public.journal_entries
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    if not exists (select 1 from public.savings_contributions
                   where journal_id = v_existing.id and goal_id = p_goal_id and kind = 'deposit') then
      raise exception 'idempotency key was already used for a different operation' using errcode = '22023';
    end if;
    return v_existing.id;
  end if;

  if v_goal.status <> 'active' then
    raise exception 'this goal is not taking deposits' using errcode = '22023';
  end if;
  if (p_from_account_id is null) = (p_personal_account_id is null) then
    raise exception 'choose one account to deposit from' using errcode = '22023';
  end if;
  v_description := coalesce(nullif(btrim(coalesce(p_note, '')), ''), left('Saving for ' || v_goal.name, 200));

  if p_from_account_id is not null then
    if p_from_account_id = v_goal.account_id then
      raise exception 'deposit from a different account than the one the goal is kept in' using errcode = '22023';
    end if;
    perform private.posting_account(p_workspace_id, p_from_account_id, private.funding_types(), 'source');
    perform private.posting_account(p_workspace_id, v_goal.account_id, private.funding_types(), 'savings');
    v_journal := private.post_journal(
      p_workspace_id, v_actor, p_effective_date, v_description, 'transfer',
      jsonb_build_array(
        private.line('debit', p_amount_paise, v_goal.account_id),
        private.line('credit', p_amount_paise, p_from_account_id)),
      p_idempotency_key
    );
  else
    if exists (select 1 from public.workspaces where id = p_workspace_id and type = 'personal') then
      raise exception 'choose one account to deposit from' using errcode = '22023';
    end if;
    -- Q4 (a): the Phase 4 linked contribution into the goal's account.
    v_journal := public.record_contribution(
      p_workspace_id, v_goal.account_id, p_amount_paise, p_effective_date, v_description,
      p_idempotency_key, p_personal_account_id, null
    );
  end if;

  insert into public.savings_contributions (workspace_id, goal_id, journal_id, member_id, kind, amount_paise)
  values (p_workspace_id, p_goal_id, v_journal, v_actor, 'deposit', p_amount_paise);

  perform private.write_audit_log(p_workspace_id, v_actor, 'goal.deposit', 'savings_goal', p_goal_id,
    jsonb_build_object('journal_id', v_journal, 'personal', p_personal_account_id is not null));
  return v_journal;
end;
$$;

create function public.withdraw_from_goal(
  p_workspace_id uuid,
  p_goal_id uuid,
  p_to_account_id uuid,
  p_amount_paise bigint,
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
  v_goal public.savings_goals%rowtype;
  v_existing public.journal_entries%rowtype;
  v_journal uuid;
begin
  perform private.assert_amount(p_amount_paise);
  select * into v_goal from public.savings_goals
  where id = p_goal_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'goal not found in this workspace' using errcode = '22023';
  end if;

  select * into v_existing from public.journal_entries
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    if not exists (select 1 from public.savings_contributions
                   where journal_id = v_existing.id and goal_id = p_goal_id and kind = 'withdrawal') then
      raise exception 'idempotency key was already used for a different operation' using errcode = '22023';
    end if;
    return v_existing.id;
  end if;

  if p_to_account_id = v_goal.account_id then
    raise exception 'withdraw to a different account than the one the goal is kept in' using errcode = '22023';
  end if;
  if p_amount_paise > private.goal_saved(p_goal_id) then
    raise exception 'a withdrawal cannot be more than the goal holds' using errcode = '22023';
  end if;
  perform private.posting_account(p_workspace_id, p_to_account_id, private.funding_types(), 'destination');
  -- The savings account may since be archived; the money still leaves it.
  v_journal := private.post_journal(
    p_workspace_id, v_actor, p_effective_date,
    coalesce(nullif(btrim(coalesce(p_note, '')), ''), left('Withdrawn from ' || v_goal.name, 200)),
    'transfer',
    jsonb_build_array(
      private.line('debit', p_amount_paise, p_to_account_id),
      private.line('credit', p_amount_paise, v_goal.account_id)),
    p_idempotency_key, null, null, null, true
  );

  insert into public.savings_contributions (workspace_id, goal_id, journal_id, member_id, kind, amount_paise)
  values (p_workspace_id, p_goal_id, v_journal, v_actor, 'withdrawal', p_amount_paise);

  perform private.write_audit_log(p_workspace_id, v_actor, 'goal.withdrawal', 'savings_goal', p_goal_id,
    jsonb_build_object('journal_id', v_journal));
  return v_journal;
end;
$$;

-- Per goal: saved, deposited and withdrawn (posted journals only), the
-- savings account's balance, and what all goals on that account hold.
-- RLS applies.
create function public.savings_goal_progress(p_workspace_id uuid)
returns table (
  goal_id uuid,
  saved_paise text,
  deposited_paise text,
  withdrawn_paise text,
  account_balance_paise text,
  account_saved_paise text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with moves as (
    select sc.goal_id,
           sum(case sc.kind when 'deposit' then sc.amount_paise else 0 end) as dep,
           sum(case sc.kind when 'withdrawal' then sc.amount_paise else 0 end) as wd
    from public.savings_contributions sc
    join public.journal_entries j on j.id = sc.journal_id and j.status = 'posted'
    where sc.workspace_id = p_workspace_id
    group by sc.goal_id
  ), g as (
    select g.id, g.account_id, coalesce(m.dep, 0) as dep, coalesce(m.wd, 0) as wd
    from public.savings_goals g
    left join moves m on m.goal_id = g.id
    where g.workspace_id = p_workspace_id
  )
  select g.id,
         (g.dep - g.wd)::text,
         g.dep::text,
         g.wd::text,
         coalesce(ab.balance_paise, '0'),
         (sum(g.dep - g.wd) over (partition by g.account_id))::text
  from g
  left join public.account_balances ab on ab.account_id = g.account_id
  order by g.id;
$$;

-- -----------------------------------------------------------------------------
-- RLS, realtime, grants
-- -----------------------------------------------------------------------------
alter table public.budgets enable row level security;
alter table public.budget_categories enable row level security;
alter table public.savings_goals enable row level security;
alter table public.savings_contributions enable row level security;

create policy "Active members read budgets"
  on public.budgets for select to authenticated
  using ((select private.is_active_member(workspace_id)));
create policy "Active members read budget limits"
  on public.budget_categories for select to authenticated
  using ((select private.is_active_member(workspace_id)));
create policy "Active members read savings goals"
  on public.savings_goals for select to authenticated
  using ((select private.is_active_member(workspace_id)));
create policy "Active members read goal movements"
  on public.savings_contributions for select to authenticated
  using ((select private.is_active_member(workspace_id)));

create trigger budgets_notify after insert or update on public.budgets
  for each row execute function private.notify_workspace_change();
create trigger budget_categories_notify after insert or update or delete on public.budget_categories
  for each row execute function private.notify_workspace_change();
create trigger savings_goals_notify after insert or update on public.savings_goals
  for each row execute function private.notify_workspace_change();
create trigger savings_contributions_notify after insert on public.savings_contributions
  for each row execute function private.notify_workspace_change();

revoke all on table public.budgets, public.budget_categories, public.savings_goals, public.savings_contributions
  from public, anon, authenticated;
grant select on table public.budgets, public.budget_categories, public.savings_goals, public.savings_contributions
  to authenticated;

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_active_member(uuid) to authenticated;
grant execute on function private.has_workspace_role(uuid, public.workspace_role[]) to authenticated;
grant execute on function private.workspace_topic_allowed(text) to authenticated;

revoke all on function
  public.create_budget(uuid, text, public.budget_period, date, date, bigint, integer, jsonb, text),
  public.update_budget(uuid, uuid, text, bigint, integer, jsonb),
  public.archive_budget(uuid, uuid),
  public.budget_progress(uuid, date, uuid),
  public.create_goal(uuid, text, bigint, date, uuid, text),
  public.update_goal(uuid, uuid, text, bigint, date),
  public.set_goal_status(uuid, uuid, public.goal_status),
  public.deposit_to_goal(uuid, uuid, bigint, date, text, text, uuid, uuid),
  public.withdraw_from_goal(uuid, uuid, uuid, bigint, date, text, text),
  public.savings_goal_progress(uuid)
  from public, anon, authenticated;

grant execute on function
  public.create_budget(uuid, text, public.budget_period, date, date, bigint, integer, jsonb, text),
  public.update_budget(uuid, uuid, text, bigint, integer, jsonb),
  public.archive_budget(uuid, uuid),
  public.budget_progress(uuid, date, uuid),
  public.create_goal(uuid, text, bigint, date, uuid, text),
  public.update_goal(uuid, uuid, text, bigint, date),
  public.set_goal_status(uuid, uuid, public.goal_status),
  public.deposit_to_goal(uuid, uuid, bigint, date, text, text, uuid, uuid),
  public.withdraw_from_goal(uuid, uuid, uuid, bigint, date, text, text),
  public.savings_goal_progress(uuid)
  to authenticated;
