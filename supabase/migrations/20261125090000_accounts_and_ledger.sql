-- =============================================================================
-- Phase 2: accounts, payment instruments, double-entry ledger, posting RPCs.
--
-- Accounting model (docs/FINANCIAL_RULES.md):
--   * Money is integer paise (BIGINT). Every amount is > 0 and <= 10^15.
--   * Normal balances: asset accounts and expenses are debit-normal;
--     liabilities, income and equity are credit-normal.
--   * The ledger is the single source of truth for balances. Opening balances
--     are posted as explicit journals against opening balance equity.
--   * Every journal balances (sum of debits = sum of credits), checked at
--     COMMIT by a constraint trigger that applies to every role.
--   * Posted journals and ledger lines are immutable. Corrections are
--     reversal journals; a journal may be reversed exactly once.
--   * Clients have SELECT only. All writes go through typed SECURITY DEFINER
--     functions that check workspace role, validate account types per event,
--     and are idempotent per (workspace, idempotency_key).
--   * UPI/debit cards are payment instruments linked to a bank account; they
--     never hold a balance.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Enumerations
-- -----------------------------------------------------------------------------
create type public.account_type as enum (
  'bank', 'cash', 'credit_card', 'loan', 'investment', 'other_asset', 'other_liability'
);
create type public.account_status as enum ('active', 'archived');
create type public.instrument_type as enum ('upi', 'debit_card', 'other');
create type public.journal_event_type as enum (
  'opening_balance', 'income', 'expense', 'transfer',
  'credit_card_purchase', 'credit_card_payment',
  'loan_disbursement', 'loan_repayment',
  'investment_purchase', 'investment_sale',
  'adjustment', 'reversal'
);
create type public.journal_status as enum ('posted', 'reversed');
create type public.ledger_side as enum ('debit', 'credit');
-- Non-account ledger targets until categories arrive (Phase 3).
create type public.ledger_nominal as enum (
  'opening_balance_equity', 'income', 'expense', 'adjustment',
  'investment_gain', 'investment_loss'
);

create function private.is_liability(p_type public.account_type)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_type in ('credit_card', 'loan', 'other_liability');
$$;

-- -----------------------------------------------------------------------------
-- accounts
-- -----------------------------------------------------------------------------
create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  name text not null
    constraint accounts_name_valid check (char_length(name) between 1 and 80 and name = btrim(name)),
  type public.account_type not null,
  institution_label text
    constraint accounts_institution_valid
    check (institution_label is null or (char_length(institution_label) between 1 and 80 and institution_label = btrim(institution_label))),
  credit_limit_paise bigint
    constraint accounts_credit_limit_range check (credit_limit_paise is null or credit_limit_paise between 0 and 1000000000000000),
  status public.account_status not null default 'active',
  archived_at timestamptz,
  created_by uuid not null,
  idempotency_key text
    constraint accounts_idempotency_key_length check (idempotency_key is null or char_length(idempotency_key) between 8 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint accounts_workspace_id_id_key unique (workspace_id, id),
  constraint accounts_credit_limit_cards_only check (credit_limit_paise is null or type = 'credit_card'),
  constraint accounts_archived_at_matches_status check ((status = 'archived') = (archived_at is not null))
);

comment on table public.accounts is
  'Balance-bearing accounts. Balances are derived from ledger_entries only.';

create unique index accounts_idempotency_key_unique
  on public.accounts (workspace_id, idempotency_key) where idempotency_key is not null;
create unique index accounts_active_name_unique
  on public.accounts (workspace_id, lower(name)) where status = 'active';
create index accounts_workspace_status_idx on public.accounts (workspace_id, status);

create function private.guard_account_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.workspace_id is distinct from old.workspace_id or new.type is distinct from old.type
     or new.created_by is distinct from old.created_by then
    raise exception 'account workspace, type and creator cannot change' using errcode = '23514';
  end if;
  if old.status = 'archived' and new.status = 'active' then
    raise exception 'archived accounts cannot be reactivated' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger accounts_guard_update
  before update on public.accounts
  for each row execute function private.guard_account_update();

create trigger accounts_set_updated_at
  before update on public.accounts
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- payment_instruments: UPI / debit cards linked to a bank account.
-- Only a display label and optionally the last 4 card digits are stored.
-- -----------------------------------------------------------------------------
create table public.payment_instruments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  type public.instrument_type not null,
  label text not null
    constraint payment_instruments_label_valid check (char_length(label) between 1 and 60 and label = btrim(label)),
  linked_account_id uuid not null,
  last4 text
    constraint payment_instruments_last4_format check (last4 is null or last4 ~ '^[0-9]{4}$'),
  status public.account_status not null default 'active',
  archived_at timestamptz,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_instruments_workspace_id_id_key unique (workspace_id, id),
  constraint payment_instruments_linked_account_fkey
    foreign key (workspace_id, linked_account_id) references public.accounts (workspace_id, id),
  constraint payment_instruments_last4_cards_only check (last4 is null or type = 'debit_card'),
  constraint payment_instruments_archived_at_matches_status check ((status = 'archived') = (archived_at is not null))
);

comment on table public.payment_instruments is
  'Payment methods linked to a bank account. Never balance-bearing; never store credentials.';

create index payment_instruments_account_idx on public.payment_instruments (linked_account_id);

create function private.guard_payment_instrument()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type public.account_type;
  v_status public.account_status;
begin
  if tg_op = 'UPDATE' then
    if new.workspace_id is distinct from old.workspace_id or new.type is distinct from old.type
       or new.linked_account_id is distinct from old.linked_account_id then
      raise exception 'instrument workspace, type and linked account cannot change' using errcode = '23514';
    end if;
    if old.status = 'archived' and new.status = 'active' then
      raise exception 'archived instruments cannot be reactivated' using errcode = '23514';
    end if;
    return new;
  end if;

  select type, status into v_type, v_status
  from public.accounts where id = new.linked_account_id and workspace_id = new.workspace_id;
  if v_type is distinct from 'bank' then
    raise exception 'payment instruments must link to a bank account' using errcode = '23514';
  end if;
  if v_status <> 'active' then
    raise exception 'payment instruments must link to an active account' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger payment_instruments_guard
  before insert or update on public.payment_instruments
  for each row execute function private.guard_payment_instrument();

create trigger payment_instruments_set_updated_at
  before update on public.payment_instruments
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- journal_entries
-- -----------------------------------------------------------------------------
create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  effective_date date not null
    constraint journal_entries_effective_date_floor check (effective_date >= date '1900-01-01'),
  description text
    constraint journal_entries_description_length check (description is null or char_length(description) between 1 and 200),
  event_type public.journal_event_type not null,
  status public.journal_status not null default 'posted',
  payment_instrument_id uuid,
  reversal_of uuid,
  reversed_by uuid,
  reason text
    constraint journal_entries_reason_length check (reason is null or char_length(reason) between 1 and 200),
  idempotency_key text not null
    constraint journal_entries_idempotency_key_length check (char_length(idempotency_key) between 8 and 120),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  constraint journal_entries_workspace_id_id_key unique (workspace_id, id),
  constraint journal_entries_idempotency_unique unique (workspace_id, idempotency_key),
  constraint journal_entries_instrument_fkey
    foreign key (workspace_id, payment_instrument_id) references public.payment_instruments (workspace_id, id),
  constraint journal_entries_reversal_of_fkey
    foreign key (workspace_id, reversal_of) references public.journal_entries (workspace_id, id),
  constraint journal_entries_reversed_by_fkey
    foreign key (workspace_id, reversed_by) references public.journal_entries (workspace_id, id),
  constraint journal_entries_reversed_status check ((status = 'reversed') = (reversed_by is not null)),
  constraint journal_entries_reversal_link check ((event_type = 'reversal') = (reversal_of is not null)),
  constraint journal_entries_reason_required
    check (event_type not in ('adjustment', 'reversal') or reason is not null),
  constraint journal_entries_reversal_is_posted check (event_type <> 'reversal' or status = 'posted')
);

comment on table public.journal_entries is
  'Posted financial events. Immutable except the posted -> reversed transition.';

create unique index journal_entries_single_reversal
  on public.journal_entries (reversal_of) where reversal_of is not null;
create index journal_entries_workspace_date_idx
  on public.journal_entries (workspace_id, effective_date desc, created_at desc);

-- -----------------------------------------------------------------------------
-- ledger_entries: the lines of a journal. Append-only.
-- -----------------------------------------------------------------------------
create table public.ledger_entries (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  journal_id uuid not null,
  line_no smallint not null constraint ledger_entries_line_no_range check (line_no between 1 and 20),
  account_id uuid,
  nominal public.ledger_nominal,
  side public.ledger_side not null,
  amount_paise bigint not null
    constraint ledger_entries_amount_range check (amount_paise > 0 and amount_paise <= 1000000000000000),
  constraint ledger_entries_journal_fkey
    foreign key (workspace_id, journal_id) references public.journal_entries (workspace_id, id),
  constraint ledger_entries_account_fkey
    foreign key (workspace_id, account_id) references public.accounts (workspace_id, id),
  constraint ledger_entries_line_unique unique (journal_id, line_no),
  constraint ledger_entries_one_target check ((account_id is null) <> (nominal is null))
);

comment on table public.ledger_entries is
  'Double-entry lines. Each journal balances; rows are never updated or deleted.';

create index ledger_entries_account_idx on public.ledger_entries (account_id) where account_id is not null;
create index ledger_entries_journal_idx on public.ledger_entries (journal_id);

-- Immutability -----------------------------------------------------------------
create function private.prevent_ledger_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'posted ledger entries are immutable; post a reversal instead' using errcode = '42501';
end;
$$;

create trigger ledger_entries_immutable
  before update or delete on public.ledger_entries
  for each row execute function private.prevent_ledger_mutation();
create trigger ledger_entries_no_truncate
  before truncate on public.ledger_entries
  for each statement execute function private.prevent_ledger_mutation();

create function private.guard_journal_update()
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
         new.payment_instrument_id, new.reversal_of, new.reason, new.idempotency_key,
         new.created_by, new.created_at)
        is distinct from
        (old.id, old.workspace_id, old.effective_date, old.description, old.event_type,
         old.payment_instrument_id, old.reversal_of, old.reason, old.idempotency_key,
         old.created_by, old.created_at) then
    raise exception 'posted journals are immutable except for being marked reversed' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger journal_entries_guard
  before update or delete on public.journal_entries
  for each row execute function private.guard_journal_update();
create trigger journal_entries_no_truncate
  before truncate on public.journal_entries
  for each statement execute function private.prevent_ledger_mutation();

-- Balance check at COMMIT, for every role ------------------------------------------
create function private.check_journal_balanced()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_journal_id uuid;
  v_lines integer;
  v_debits numeric;
  v_credits numeric;
begin
  -- Separate branches: PL/pgSQL resolves NEW fields per table.
  if tg_table_name = 'journal_entries' then
    v_journal_id := new.id;
  else
    v_journal_id := new.journal_id;
  end if;

  select count(*),
         coalesce(sum(amount_paise) filter (where side = 'debit'), 0),
         coalesce(sum(amount_paise) filter (where side = 'credit'), 0)
    into v_lines, v_debits, v_credits
  from public.ledger_entries
  where journal_id = v_journal_id;

  if v_lines < 2 then
    raise exception 'journal % must have at least two lines', v_journal_id using errcode = '23514';
  end if;
  if v_debits <> v_credits then
    raise exception 'journal % is unbalanced: debits % <> credits %', v_journal_id, v_debits, v_credits
      using errcode = '23514';
  end if;
  return null;
end;
$$;

create constraint trigger journal_entries_balanced
  after insert on public.journal_entries
  deferrable initially deferred
  for each row execute function private.check_journal_balanced();
create constraint trigger ledger_entries_balanced
  after insert on public.ledger_entries
  deferrable initially deferred
  for each row execute function private.check_journal_balanced();

-- -----------------------------------------------------------------------------
-- Balances. Natural sign: money held for assets, amount owed for liabilities.
-- Amounts leave the database as text so no client parses them as floats.
-- security_invoker: RLS of the caller applies.
-- -----------------------------------------------------------------------------
create view public.account_balances
with (security_invoker = true)
as
select
  a.id as account_id,
  a.workspace_id,
  a.name,
  a.type,
  a.status,
  a.institution_label,
  a.credit_limit_paise::text as credit_limit_paise,
  (
    (case when a.type in ('credit_card', 'loan', 'other_liability') then -1 else 1 end)
    * coalesce(sum(case l.side when 'debit' then l.amount_paise else -l.amount_paise end), 0)
  )::text as balance_paise,
  a.created_at
from public.accounts a
left join public.ledger_entries l on l.account_id = a.id
group by a.id;

comment on view public.account_balances is
  'Derived balances per account (natural sign, paise as text). Respects caller RLS.';

create function private.account_balance(p_account_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select (case when private.is_liability(a.type) then -1 else 1 end)
         * coalesce(sum(case l.side when 'debit' then l.amount_paise else -l.amount_paise end), 0)::bigint
  from public.accounts a
  left join public.ledger_entries l on l.account_id = a.id
  where a.id = p_account_id
  group by a.id, a.type;
$$;

-- -----------------------------------------------------------------------------
-- Authorization and validation helpers (internal).
-- -----------------------------------------------------------------------------
-- Returns the caller's user id if they hold one of p_roles in an ACTIVE
-- workspace; otherwise raises 42501. Non-members get the same error as
-- insufficient roles, so workspace existence is not revealed.
create function private.require_workspace_role(p_workspace_id uuid, p_roles public.workspace_role[])
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = p_workspace_id
      and m.user_id = v_user_id
      and m.status = 'active'
      and m.role = any (p_roles)
      and w.status = 'active'
  ) then
    raise exception 'not authorized for this workspace' using errcode = '42501';
  end if;
  return v_user_id;
end;
$$;

create function private.assert_amount(p_amount bigint, p_label text default 'amount')
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_amount is null or p_amount <= 0 or p_amount > 1000000000000000 then
    raise exception '% must be between 1 and 1000000000000000 paise', p_label using errcode = '22023';
  end if;
end;
$$;

-- Fetches and share-locks an account of the workspace, checking type and status.
create function private.posting_account(
  p_workspace_id uuid,
  p_account_id uuid,
  p_allowed_types public.account_type[],
  p_label text
)
returns public.accounts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account public.accounts%rowtype;
begin
  select * into v_account
  from public.accounts
  where id = p_account_id and workspace_id = p_workspace_id
  for share;

  if not found then
    raise exception '% account not found in this workspace', p_label using errcode = '22023';
  end if;
  if v_account.status <> 'active' then
    raise exception '% account is archived', p_label using errcode = '22023';
  end if;
  if not (v_account.type = any (p_allowed_types)) then
    raise exception '% account must be one of: %', p_label, array_to_string(p_allowed_types, ', ')
      using errcode = '22023';
  end if;
  return v_account;
end;
$$;

-- -----------------------------------------------------------------------------
-- Core posting routine (internal; never executable by API roles).
-- p_lines: jsonb array of {account_id | nominal, side, amount_paise}.
-- Idempotent: an existing journal with the same key is returned unchanged.
-- -----------------------------------------------------------------------------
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
  p_allow_archived boolean default false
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
      reversal_of, reason, idempotency_key, created_by
    ) values (
      p_workspace_id, p_effective_date, v_description, p_event_type, p_payment_instrument_id,
      p_reversal_of, v_reason, p_idempotency_key, p_actor_id
    )
    returning id into v_journal_id;
  exception when unique_violation then
    -- A concurrent request with the same key won the race.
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

    insert into public.ledger_entries (workspace_id, journal_id, line_no, account_id, nominal, side, amount_paise)
    values (p_workspace_id, v_journal_id, v_line_no, v_account_id, v_nominal, v_side, v_amount);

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

-- Builds a two-sided line object.
create function private.line(
  p_side public.ledger_side,
  p_amount bigint,
  p_account_id uuid default null,
  p_nominal public.ledger_nominal default null
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'side', p_side, 'amount_paise', p_amount::text,
    'account_id', p_account_id, 'nominal', p_nominal
  ));
$$;

-- Asset accounts that hold money and can fund or receive payments.
create function private.funding_types()
returns public.account_type[]
language sql
immutable
set search_path = ''
as $$
  select array['bank', 'cash', 'other_asset']::public.account_type[];
$$;

-- =============================================================================
-- Public RPCs (EXECUTE granted to authenticated only)
-- =============================================================================

-- Creates an account and, if non-zero, its opening balance journal.
-- p_opening_balance_paise is in natural sign: money held for assets, amount
-- owed for liabilities. Owners and admins only.
create function public.create_account(
  p_workspace_id uuid,
  p_name text,
  p_type public.account_type,
  p_opening_balance_paise bigint,
  p_opening_date date,
  p_idempotency_key text,
  p_institution_label text default null,
  p_credit_limit_paise bigint default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_account_id uuid;
  v_opening bigint := coalesce(p_opening_balance_paise, 0);
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'idempotency key must be 8 to 100 characters' using errcode = '22023';
  end if;

  select id into v_account_id
  from public.accounts
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    return v_account_id;
  end if;

  if v_opening < 0 then
    raise exception 'opening balance cannot be negative' using errcode = '22023';
  end if;
  if v_opening > 0 then
    perform private.assert_amount(v_opening, 'opening balance');
  end if;

  insert into public.accounts (
    workspace_id, name, type, institution_label, credit_limit_paise, created_by, idempotency_key
  ) values (
    p_workspace_id, btrim(p_name), p_type, nullif(btrim(coalesce(p_institution_label, '')), ''),
    p_credit_limit_paise, v_actor, p_idempotency_key
  )
  returning id into v_account_id;

  if v_opening > 0 then
    perform private.post_journal(
      p_workspace_id, v_actor, coalesce(p_opening_date, current_date), 'Opening balance',
      'opening_balance',
      case when private.is_liability(p_type) then
        jsonb_build_array(
          private.line('debit', v_opening, null, 'opening_balance_equity'),
          private.line('credit', v_opening, v_account_id))
      else
        jsonb_build_array(
          private.line('debit', v_opening, v_account_id),
          private.line('credit', v_opening, null, 'opening_balance_equity'))
      end,
      'opening:' || v_account_id::text
    );
  end if;

  perform private.write_audit_log(
    p_workspace_id, v_actor, 'account.created', 'account', v_account_id,
    jsonb_build_object('type', p_type)
  );
  return v_account_id;
end;
$$;

-- Archives an account (no new postings) and its payment instruments.
-- History and balance remain. Owners and admins only.
create function public.archive_account(p_workspace_id uuid, p_account_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
begin
  update public.accounts
  set status = 'archived', archived_at = now()
  where id = p_account_id and workspace_id = p_workspace_id and status = 'active';
  if not found then
    raise exception 'active account not found in this workspace' using errcode = '22023';
  end if;

  update public.payment_instruments
  set status = 'archived', archived_at = now()
  where linked_account_id = p_account_id and workspace_id = p_workspace_id and status = 'active';

  perform private.write_audit_log(p_workspace_id, v_actor, 'account.archived', 'account', p_account_id, '{}'::jsonb);
end;
$$;

-- Links a UPI handle / debit card (label + optional last 4 digits) to a bank account.
create function public.create_payment_instrument(
  p_workspace_id uuid,
  p_type public.instrument_type,
  p_label text,
  p_linked_account_id uuid,
  p_last4 text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_id uuid;
begin
  perform private.posting_account(p_workspace_id, p_linked_account_id, array['bank']::public.account_type[], 'linked');

  insert into public.payment_instruments (workspace_id, type, label, linked_account_id, last4, created_by)
  values (p_workspace_id, p_type, btrim(p_label), p_linked_account_id, nullif(btrim(coalesce(p_last4, '')), ''), v_actor)
  returning id into v_id;

  perform private.write_audit_log(
    p_workspace_id, v_actor, 'payment_instrument.created', 'payment_instrument', v_id,
    jsonb_build_object('type', p_type)
  );
  return v_id;
end;
$$;

create function public.archive_payment_instrument(p_workspace_id uuid, p_instrument_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
begin
  update public.payment_instruments
  set status = 'archived', archived_at = now()
  where id = p_instrument_id and workspace_id = p_workspace_id and status = 'active';
  if not found then
    raise exception 'active payment instrument not found in this workspace' using errcode = '22023';
  end if;
  perform private.write_audit_log(
    p_workspace_id, v_actor, 'payment_instrument.archived', 'payment_instrument', p_instrument_id, '{}'::jsonb
  );
end;
$$;

-- Income into a money account: Dr asset, Cr income.
create function public.record_income(
  p_workspace_id uuid,
  p_account_id uuid,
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
begin
  perform private.assert_amount(p_amount_paise);
  perform private.posting_account(p_workspace_id, p_account_id, private.funding_types(), 'destination');
  return private.post_journal(
    p_workspace_id, v_actor, p_effective_date, p_description, 'income',
    jsonb_build_array(
      private.line('debit', p_amount_paise, p_account_id),
      private.line('credit', p_amount_paise, null, 'income')),
    p_idempotency_key
  );
end;
$$;

-- Expense from a money account (Dr expense, Cr asset) or a credit-card
-- purchase (Dr expense, Cr card liability). A UPI/debit-card instrument is
-- payment metadata only and must be linked to the funding bank account.
create function public.record_expense(
  p_workspace_id uuid,
  p_funding_account_id uuid,
  p_amount_paise bigint,
  p_effective_date date,
  p_description text,
  p_idempotency_key text,
  p_payment_instrument_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin', 'member']::public.workspace_role[]);
  v_account public.accounts%rowtype;
begin
  perform private.assert_amount(p_amount_paise);
  v_account := private.posting_account(
    p_workspace_id, p_funding_account_id,
    private.funding_types() || 'credit_card'::public.account_type, 'funding'
  );

  if p_payment_instrument_id is not null and not exists (
    select 1 from public.payment_instruments
    where id = p_payment_instrument_id and workspace_id = p_workspace_id
      and status = 'active' and linked_account_id = p_funding_account_id
  ) then
    raise exception 'payment instrument must be active and linked to the funding bank account'
      using errcode = '22023';
  end if;

  return private.post_journal(
    p_workspace_id, v_actor, p_effective_date, p_description,
    case when v_account.type = 'credit_card' then 'credit_card_purchase' else 'expense' end::public.journal_event_type,
    jsonb_build_array(
      private.line('debit', p_amount_paise, null, 'expense'),
      private.line('credit', p_amount_paise, p_funding_account_id)),
    p_idempotency_key,
    null, null, p_payment_instrument_id
  );
end;
$$;

-- Transfer between owned money accounts: no income or expense.
create function public.record_transfer(
  p_workspace_id uuid,
  p_from_account_id uuid,
  p_to_account_id uuid,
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
begin
  perform private.assert_amount(p_amount_paise);
  if p_from_account_id = p_to_account_id then
    raise exception 'source and destination accounts must differ' using errcode = '22023';
  end if;
  perform private.posting_account(p_workspace_id, p_from_account_id, private.funding_types(), 'source');
  perform private.posting_account(p_workspace_id, p_to_account_id, private.funding_types(), 'destination');
  return private.post_journal(
    p_workspace_id, v_actor, p_effective_date, p_description, 'transfer',
    jsonb_build_array(
      private.line('debit', p_amount_paise, p_to_account_id),
      private.line('credit', p_amount_paise, p_from_account_id)),
    p_idempotency_key
  );
end;
$$;

-- Credit-card bill payment: Dr card liability, Cr money account.
-- Not an expense (the purchases already were).
create function public.pay_credit_card(
  p_workspace_id uuid,
  p_from_account_id uuid,
  p_card_account_id uuid,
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
begin
  perform private.assert_amount(p_amount_paise);
  perform private.posting_account(p_workspace_id, p_from_account_id, private.funding_types(), 'source');
  perform private.posting_account(p_workspace_id, p_card_account_id, array['credit_card']::public.account_type[], 'card');
  return private.post_journal(
    p_workspace_id, v_actor, p_effective_date, p_description, 'credit_card_payment',
    jsonb_build_array(
      private.line('debit', p_amount_paise, p_card_account_id),
      private.line('credit', p_amount_paise, p_from_account_id)),
    p_idempotency_key
  );
end;
$$;

-- Loan proceeds: Dr money account, Cr loan liability.
create function public.record_loan_disbursement(
  p_workspace_id uuid,
  p_loan_account_id uuid,
  p_to_account_id uuid,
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
begin
  perform private.assert_amount(p_amount_paise);
  perform private.posting_account(p_workspace_id, p_loan_account_id, array['loan']::public.account_type[], 'loan');
  perform private.posting_account(p_workspace_id, p_to_account_id, private.funding_types(), 'destination');
  return private.post_journal(
    p_workspace_id, v_actor, p_effective_date, p_description, 'loan_disbursement',
    jsonb_build_array(
      private.line('debit', p_amount_paise, p_to_account_id),
      private.line('credit', p_amount_paise, p_loan_account_id)),
    p_idempotency_key
  );
end;
$$;

-- Loan repayment: principal reduces the liability; interest and fees are
-- expenses. Dr loan (principal), Dr expense (interest + fees), Cr money account.
create function public.record_loan_repayment(
  p_workspace_id uuid,
  p_from_account_id uuid,
  p_loan_account_id uuid,
  p_principal_paise bigint,
  p_interest_paise bigint,
  p_fees_paise bigint,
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
  v_principal bigint := coalesce(p_principal_paise, 0);
  v_charges bigint := coalesce(p_interest_paise, 0) + coalesce(p_fees_paise, 0);
  v_lines jsonb := '[]'::jsonb;
begin
  if v_principal < 0 or coalesce(p_interest_paise, 0) < 0 or coalesce(p_fees_paise, 0) < 0 then
    raise exception 'repayment components cannot be negative' using errcode = '22023';
  end if;
  perform private.assert_amount(v_principal + v_charges, 'total repayment');
  perform private.posting_account(p_workspace_id, p_from_account_id, private.funding_types(), 'source');
  perform private.posting_account(p_workspace_id, p_loan_account_id, array['loan']::public.account_type[], 'loan');

  if v_principal > private.account_balance(p_loan_account_id) then
    raise exception 'principal exceeds the outstanding loan balance' using errcode = '22023';
  end if;

  if v_principal > 0 then
    v_lines := v_lines || private.line('debit', v_principal, p_loan_account_id);
  end if;
  if v_charges > 0 then
    v_lines := v_lines || private.line('debit', v_charges, null, 'expense');
  end if;
  v_lines := v_lines || private.line('credit', v_principal + v_charges, p_from_account_id);

  return private.post_journal(
    p_workspace_id, v_actor, p_effective_date, p_description, 'loan_repayment', v_lines, p_idempotency_key
  );
end;
$$;

-- Investment purchase: value moves from cash/bank to the investment asset;
-- not a consumption expense. Fees are expenses.
create function public.record_investment_purchase(
  p_workspace_id uuid,
  p_from_account_id uuid,
  p_investment_account_id uuid,
  p_amount_paise bigint,
  p_fees_paise bigint,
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
  v_fees bigint := coalesce(p_fees_paise, 0);
  v_lines jsonb;
begin
  perform private.assert_amount(p_amount_paise);
  if v_fees < 0 then
    raise exception 'fees cannot be negative' using errcode = '22023';
  end if;
  perform private.posting_account(p_workspace_id, p_from_account_id, private.funding_types(), 'source');
  perform private.posting_account(p_workspace_id, p_investment_account_id, array['investment']::public.account_type[], 'investment');

  v_lines := jsonb_build_array(private.line('debit', p_amount_paise, p_investment_account_id));
  if v_fees > 0 then
    v_lines := v_lines || private.line('debit', v_fees, null, 'expense');
  end if;
  v_lines := v_lines || private.line('credit', p_amount_paise + v_fees, p_from_account_id);

  return private.post_journal(
    p_workspace_id, v_actor, p_effective_date, p_description, 'investment_purchase', v_lines, p_idempotency_key
  );
end;
$$;

-- Investment sale: Dr money account (proceeds), Cr investment (cost basis
-- removed), and the difference as realized gain (Cr) or loss (Dr).
create function public.record_investment_sale(
  p_workspace_id uuid,
  p_investment_account_id uuid,
  p_to_account_id uuid,
  p_proceeds_paise bigint,
  p_cost_basis_paise bigint,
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
  v_proceeds bigint := coalesce(p_proceeds_paise, 0);
  v_basis bigint := coalesce(p_cost_basis_paise, 0);
  v_lines jsonb := '[]'::jsonb;
begin
  if v_proceeds < 0 then
    raise exception 'proceeds cannot be negative' using errcode = '22023';
  end if;
  perform private.assert_amount(v_basis, 'cost basis');
  perform private.posting_account(p_workspace_id, p_investment_account_id, array['investment']::public.account_type[], 'investment');
  perform private.posting_account(p_workspace_id, p_to_account_id, private.funding_types(), 'destination');

  if v_basis > private.account_balance(p_investment_account_id) then
    raise exception 'cost basis exceeds the investment account balance' using errcode = '22023';
  end if;

  if v_proceeds > 0 then
    perform private.assert_amount(v_proceeds, 'proceeds');
    v_lines := v_lines || private.line('debit', v_proceeds, p_to_account_id);
  end if;
  if v_proceeds < v_basis then
    v_lines := v_lines || private.line('debit', v_basis - v_proceeds, null, 'investment_loss');
  end if;
  v_lines := v_lines || private.line('credit', v_basis, p_investment_account_id);
  if v_proceeds > v_basis then
    v_lines := v_lines || private.line('credit', v_proceeds - v_basis, null, 'investment_gain');
  end if;

  return private.post_journal(
    p_workspace_id, v_actor, p_effective_date, p_description, 'investment_sale', v_lines, p_idempotency_key
  );
end;
$$;

-- Reconciliation: posts an explicit, reasoned adjustment so the account's
-- ledger balance equals p_actual_balance_paise. Never overwrites balances.
-- Returns null if no adjustment was needed. Owners and admins only.
create function public.reconcile_account(
  p_workspace_id uuid,
  p_account_id uuid,
  p_actual_balance_paise bigint,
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
  v_account public.accounts%rowtype;
  v_diff bigint;
  v_increase_side public.ledger_side;
  v_amount bigint;
begin
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'a reason is required for adjustments' using errcode = '22023';
  end if;
  if p_actual_balance_paise is null or abs(p_actual_balance_paise) > 1000000000000000 then
    raise exception 'actual balance is out of range' using errcode = '22023';
  end if;

  if exists (select 1 from public.journal_entries
             where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key) then
    return (select id from public.journal_entries
            where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key);
  end if;

  v_account := private.posting_account(
    p_workspace_id, p_account_id,
    enum_range(null::public.account_type), 'reconciled'
  );
  v_diff := p_actual_balance_paise - private.account_balance(p_account_id);
  if v_diff = 0 then
    return null;
  end if;

  -- Side that INCREASES the natural balance of this account.
  v_increase_side := case when private.is_liability(v_account.type) then 'credit' else 'debit' end;
  v_amount := abs(v_diff);

  return private.post_journal(
    p_workspace_id, v_actor, p_effective_date, 'Reconciliation adjustment', 'adjustment',
    case when v_diff > 0 then
      jsonb_build_array(
        private.line(v_increase_side, v_amount, p_account_id),
        private.line(case v_increase_side when 'debit' then 'credit' else 'debit' end::public.ledger_side,
                     v_amount, null, 'adjustment'))
    else
      jsonb_build_array(
        private.line(case v_increase_side when 'debit' then 'credit' else 'debit' end::public.ledger_side,
                     v_amount, p_account_id),
        private.line(v_increase_side, v_amount, null, 'adjustment'))
    end,
    p_idempotency_key,
    p_reason
  );
end;
$$;

-- Reverses a posted journal by posting its mirror image and marking the
-- original reversed. A journal is reversed at most once; reversals cannot be
-- reversed. Owners/admins, or the member who posted it.
create function public.reverse_journal(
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

  -- Idempotent retry of a reversal that already happened with this key.
  if v_journal.status = 'reversed' then
    select id into v_reversal_id from public.journal_entries
    where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key and reversal_of = p_journal_id;
    if found then
      return v_reversal_id;
    end if;
    raise exception 'journal is already reversed' using errcode = '22023';
  end if;
  if v_journal.event_type = 'reversal' then
    raise exception 'a reversal cannot itself be reversed; post a new entry instead' using errcode = '22023';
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
             'nominal', nominal))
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

-- -----------------------------------------------------------------------------
-- Row Level Security: active members read their workspace's records.
-- -----------------------------------------------------------------------------
alter table public.accounts enable row level security;
alter table public.payment_instruments enable row level security;
alter table public.journal_entries enable row level security;
alter table public.ledger_entries enable row level security;

create policy "Active members read accounts"
  on public.accounts for select to authenticated
  using ((select private.is_active_member(workspace_id)));

create policy "Active members read payment instruments"
  on public.payment_instruments for select to authenticated
  using ((select private.is_active_member(workspace_id)));

create policy "Active members read journals"
  on public.journal_entries for select to authenticated
  using ((select private.is_active_member(workspace_id)));

create policy "Active members read ledger entries"
  on public.ledger_entries for select to authenticated
  using ((select private.is_active_member(workspace_id)));

-- -----------------------------------------------------------------------------
-- Grants: SELECT only for clients; every write goes through the RPCs above.
-- -----------------------------------------------------------------------------
revoke all on table public.accounts, public.payment_instruments, public.journal_entries,
  public.ledger_entries, public.account_balances
  from public, anon, authenticated;
grant select on table public.accounts, public.payment_instruments, public.journal_entries,
  public.ledger_entries, public.account_balances
  to authenticated;

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_active_member(uuid) to authenticated;
grant execute on function private.has_workspace_role(uuid, public.workspace_role[]) to authenticated;

revoke all on function
  public.create_account(uuid, text, public.account_type, bigint, date, text, text, bigint),
  public.archive_account(uuid, uuid),
  public.create_payment_instrument(uuid, public.instrument_type, text, uuid, text),
  public.archive_payment_instrument(uuid, uuid),
  public.record_income(uuid, uuid, bigint, date, text, text),
  public.record_expense(uuid, uuid, bigint, date, text, text, uuid),
  public.record_transfer(uuid, uuid, uuid, bigint, date, text, text),
  public.pay_credit_card(uuid, uuid, uuid, bigint, date, text, text),
  public.record_loan_disbursement(uuid, uuid, uuid, bigint, date, text, text),
  public.record_loan_repayment(uuid, uuid, uuid, bigint, bigint, bigint, date, text, text),
  public.record_investment_purchase(uuid, uuid, uuid, bigint, bigint, date, text, text),
  public.record_investment_sale(uuid, uuid, uuid, bigint, bigint, date, text, text),
  public.reconcile_account(uuid, uuid, bigint, date, text, text),
  public.reverse_journal(uuid, uuid, text, text, date)
  from public, anon, authenticated;

grant execute on function
  public.create_account(uuid, text, public.account_type, bigint, date, text, text, bigint),
  public.archive_account(uuid, uuid),
  public.create_payment_instrument(uuid, public.instrument_type, text, uuid, text),
  public.archive_payment_instrument(uuid, uuid),
  public.record_income(uuid, uuid, bigint, date, text, text),
  public.record_expense(uuid, uuid, bigint, date, text, text, uuid),
  public.record_transfer(uuid, uuid, uuid, bigint, date, text, text),
  public.pay_credit_card(uuid, uuid, uuid, bigint, date, text, text),
  public.record_loan_disbursement(uuid, uuid, uuid, bigint, date, text, text),
  public.record_loan_repayment(uuid, uuid, uuid, bigint, bigint, bigint, date, text, text),
  public.record_investment_purchase(uuid, uuid, uuid, bigint, bigint, date, text, text),
  public.record_investment_sale(uuid, uuid, uuid, bigint, bigint, date, text, text),
  public.reconcile_account(uuid, uuid, bigint, date, text, text),
  public.reverse_journal(uuid, uuid, text, text, date)
  to authenticated;
