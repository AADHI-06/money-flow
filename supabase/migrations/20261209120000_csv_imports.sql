-- =============================================================================
-- Phase 7 (ADR 0008): CSV import.
--
--   The server parses and normalises the file (Q1 (a)); create_import checks
--   every value again and stores rows for review. Nothing is posted until
--   commit_import, which posts every included row through the existing
--   posting RPCs in ONE transaction (Q5 (a)): any failure posts nothing.
--
--   What a row becomes (Q3 (a)), from the statement account's point of view
--   (amount < 0 = money out):
--     bank/cash/other asset, money out: expense  -> record_expense
--                                       transfer -> record_transfer, or
--                                                   pay_credit_card when the
--                                                   other account is a card
--     bank/cash/other asset, money in:  income   -> record_income
--                                       transfer -> record_transfer
--     credit card, money out:           expense  -> record_expense (card purchase)
--     credit card, money in:            transfer -> pay_credit_card (default skip)
--   Each row posts with idempotency key 'import:<batch>:<row>'.
--
--   Possible duplicate (Q4 (a)): a posted journal with a line on the same
--   account, same date, same amount, same direction; or an earlier row of the
--   same file with the same date and signed amount. Such rows start excluded.
--
--   reverse_import (Q6 (a)) reverses every still-posted journal of a batch in
--   one transaction.
--   Owners and admins import (Personal: the owner).
-- =============================================================================

create type public.import_status as enum ('draft', 'committed', 'cancelled', 'reversed');
create type public.import_row_status as enum ('ready', 'duplicate', 'invalid');
create type public.import_row_kind as enum ('expense', 'income', 'transfer', 'skip');

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  account_id uuid not null,
  file_name text not null
    constraint import_batches_file_name_valid check (char_length(file_name) between 1 and 120),
  fingerprint text not null
    constraint import_batches_fingerprint_format check (fingerprint ~ '^[0-9a-f]{64}$'),
  mapping jsonb not null
    constraint import_batches_mapping_object check (jsonb_typeof(mapping) = 'object'),
  status public.import_status not null default 'draft',
  row_count integer not null constraint import_batches_row_count_range check (row_count between 1 and 2000),
  imported_count integer not null default 0,
  skipped_count integer not null default 0,
  rejected_count integer not null default 0,
  created_by uuid not null,
  idempotency_key text not null
    constraint import_batches_idempotency_key_length check (char_length(idempotency_key) between 8 and 100),
  commit_key text
    constraint import_batches_commit_key_length check (commit_key is null or char_length(commit_key) between 8 and 100),
  committed_by uuid,
  committed_at timestamptz,
  reversed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint import_batches_workspace_id_id_key unique (workspace_id, id),
  constraint import_batches_idempotency_unique unique (workspace_id, idempotency_key),
  constraint import_batches_account_fkey
    foreign key (workspace_id, account_id) references public.accounts (workspace_id, id),
  constraint import_batches_committed_fields check (
    (status in ('committed', 'reversed')) = (committed_at is not null and commit_key is not null)
  ),
  constraint import_batches_reversed_at_matches_status check ((status = 'reversed') = (reversed_at is not null))
);

comment on table public.import_batches is
  'CSV import batches (ADR 0008). The file itself is never stored; rows are normalised values only.';

create index import_batches_workspace_idx on public.import_batches (workspace_id, status, created_at desc);
create index import_batches_fingerprint_idx on public.import_batches (account_id, fingerprint)
  where status in ('committed', 'reversed');

create table public.import_rows (
  batch_id uuid not null,
  workspace_id uuid not null,
  row_no integer not null constraint import_rows_row_no_range check (row_no between 1 and 100000),
  effective_date date,
  amount_paise bigint
    constraint import_rows_amount_range
    check (amount_paise is null or (amount_paise <> 0 and abs(amount_paise) <= 1000000000000000)),
  description text
    constraint import_rows_description_length check (description is null or char_length(description) <= 200),
  category_id uuid references public.categories (id) on delete restrict,
  category_note text
    constraint import_rows_category_note_length check (category_note is null or char_length(category_note) <= 60),
  kind public.import_row_kind not null,
  counter_account_id uuid,
  status public.import_row_status not null,
  include boolean not null default false,
  errors text[] not null default '{}',
  duplicate_of uuid references public.journal_entries (id),
  duplicate_of_row integer,
  journal_id uuid references public.journal_entries (id),
  primary key (batch_id, row_no),
  constraint import_rows_batch_fkey
    foreign key (workspace_id, batch_id) references public.import_batches (workspace_id, id) on delete cascade,
  constraint import_rows_counter_account_fkey
    foreign key (workspace_id, counter_account_id) references public.accounts (workspace_id, id),
  constraint import_rows_invalid_shape check (
    (status = 'invalid') = (cardinality(errors) > 0)
    and (status = 'invalid' or (effective_date is not null and amount_paise is not null))
  ),
  constraint import_rows_include_valid check (not include or (status <> 'invalid' and kind <> 'skip'))
);

create index import_rows_workspace_idx on public.import_rows (workspace_id);
create unique index import_rows_journal_unique on public.import_rows (journal_id) where journal_id is not null;

-- One remembered column mapping per account; the latest committed import wins.
create table public.account_import_mappings (
  account_id uuid primary key,
  workspace_id uuid not null,
  mapping jsonb not null constraint account_import_mappings_object check (jsonb_typeof(mapping) = 'object'),
  updated_at timestamptz not null default now(),
  constraint account_import_mappings_account_fkey
    foreign key (workspace_id, account_id) references public.accounts (workspace_id, id)
);

create trigger import_batches_set_updated_at before update on public.import_batches
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create function private.import_account_types()
returns public.account_type[]
language sql
immutable
set search_path = ''
as $$
  select array['bank', 'cash', 'other_asset', 'credit_card']::public.account_type[];
$$;

-- Category id usable in the workspace for a kind, by name (case-insensitive).
-- Workspace categories win over system ones of the same name.
create function private.match_category(p_workspace_id uuid, p_kind public.category_kind, p_name text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id from public.categories c
  where c.kind = p_kind and c.status = 'active'
    and (c.workspace_id = p_workspace_id or c.workspace_id is null)
    and lower(c.name) = lower(btrim(p_name))
  order by (c.workspace_id is null), c.parent_id is not null, c.created_at
  limit 1;
$$;

-- Checks one row's review choices against the batch's account. Returns an
-- error message, or null when the choice is allowed.
create function private.import_choice_error(
  p_workspace_id uuid,
  p_account public.accounts,
  p_amount bigint,
  p_kind public.import_row_kind,
  p_category_id uuid,
  p_counter_account_id uuid
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_card boolean := p_account.type = 'credit_card';
  v_counter public.accounts%rowtype;
begin
  if p_kind = 'skip' then
    return null;
  end if;
  if p_kind = 'expense' and p_amount > 0 then
    return 'money coming in cannot be an expense';
  end if;
  if p_kind = 'income' and (p_amount < 0 or v_card) then
    return case when v_card then 'a card statement row cannot be income' else 'money going out cannot be income' end;
  end if;
  if p_kind = 'transfer' and v_card and p_amount < 0 then
    return 'a card purchase is an expense, not a transfer';
  end if;

  if p_kind in ('expense', 'income') then
    if p_counter_account_id is not null then
      return 'only a transfer has another account';
    end if;
    if p_category_id is not null and not exists (
      select 1 from public.categories
      where id = p_category_id and kind = p_kind::text::public.category_kind and status = 'active'
        and (workspace_id = p_workspace_id or workspace_id is null)
    ) then
      return format('choose an active %s category', p_kind);
    end if;
    return null;
  end if;

  -- transfer
  if p_category_id is not null then
    return 'a transfer has no category';
  end if;
  if p_counter_account_id is null then
    return 'choose the other account for this transfer';
  end if;
  if p_counter_account_id = p_account.id then
    return 'the other account must be a different account';
  end if;
  select * into v_counter from public.accounts
  where id = p_counter_account_id and workspace_id = p_workspace_id;
  if not found or v_counter.status <> 'active' then
    return 'the other account was not found or is archived';
  end if;
  if v_card then
    if not (v_counter.type = any (private.funding_types())) then
      return 'a card payment must come from a bank, cash or other asset account';
    end if;
  elsif p_amount > 0 then
    if not (v_counter.type = any (private.funding_types())) then
      return 'money can only come in from a bank, cash or other asset account';
    end if;
  elsif not (v_counter.type = any (private.funding_types() || 'credit_card'::public.account_type)) then
    return 'money can only go to a bank, cash, other asset or credit card account';
  end if;
  return null;
end;
$$;

-- -----------------------------------------------------------------------------
-- create_import
-- p_rows: [{ "row_no": int, "date": "YYYY-MM-DD" | null,
--            "amount_paise": "<signed integer>" | null,
--            "description": text | null, "category": text | null,
--            "errors": [text] }]
-- Rows arriving with errors are stored as invalid. Every other row is checked
-- again here, so nothing the caller sends is trusted.
-- -----------------------------------------------------------------------------
create function public.create_import(
  p_workspace_id uuid,
  p_account_id uuid,
  p_file_name text,
  p_fingerprint text,
  p_mapping jsonb,
  p_rows jsonb,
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
  v_id uuid;
  v_file_name text := left(btrim(regexp_replace(coalesce(p_file_name, ''), '[[:cntrl:]/\\]', '', 'g')), 120);
  v_row jsonb;
  v_row_no integer;
  v_seen integer[] := '{}';
  v_errors text[];
  v_date date;
  v_amount bigint;
  v_description text;
  v_category_name text;
  v_category_id uuid;
  v_category_note text;
  v_kind public.import_row_kind;
  v_status public.import_row_status;
  v_dup uuid;
  v_dup_row integer;
  v_count integer := 0;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'idempotency key must be 8 to 100 characters' using errcode = '22023';
  end if;
  select id into v_id from public.import_batches
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    return v_id;
  end if;

  v_account := private.posting_account(p_workspace_id, p_account_id, private.import_account_types(), 'statement');
  if v_file_name = '' then
    v_file_name := 'statement.csv';
  end if;
  if p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid file fingerprint' using errcode = '22023';
  end if;
  if p_mapping is null or jsonb_typeof(p_mapping) <> 'object' or octet_length(p_mapping::text) > 2000 then
    raise exception 'invalid column mapping' using errcode = '22023';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 2000 then
    raise exception 'an import needs 1 to 2000 rows' using errcode = '22023';
  end if;

  insert into public.import_batches (workspace_id, account_id, file_name, fingerprint, mapping, row_count,
                                     created_by, idempotency_key)
  values (p_workspace_id, p_account_id, v_file_name, p_fingerprint, p_mapping, jsonb_array_length(p_rows),
          v_actor, p_idempotency_key)
  returning id into v_id;

  for v_row in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(v_row) <> 'object' or coalesce(v_row ->> 'row_no', '') !~ '^[0-9]{1,6}$' then
      raise exception 'row % has no valid row number', v_count + 1 using errcode = '22023';
    end if;
    v_row_no := (v_row ->> 'row_no')::integer;
    if v_row_no < 1 or v_row_no = any (v_seen) then
      raise exception 'row numbers must be positive and unique' using errcode = '22023';
    end if;
    v_seen := v_seen || v_row_no;
    v_count := v_count + 1;

    v_errors := '{}';
    if jsonb_typeof(v_row -> 'errors') = 'array' then
      select coalesce(array_agg(left(e, 120)), '{}') into v_errors
      from (select value as e from jsonb_array_elements_text(v_row -> 'errors') limit 5) x
      where btrim(e) <> '';
    end if;

    v_date := null;
    if v_row ->> 'date' is not null then
      if v_row ->> 'date' !~ '^\d{4}-\d{2}-\d{2}$' then
        v_errors := v_errors || 'the date is not valid'::text;
      else
        begin
          v_date := (v_row ->> 'date')::date;
        exception when others then
          v_errors := v_errors || 'the date is not valid'::text;
        end;
      end if;
      if v_date is not null and v_date > current_date + 366 then
        v_errors := v_errors || 'the date is more than a year ahead'::text;
        v_date := null;
      elsif v_date is not null and v_date < date '1900-01-01' then
        v_errors := v_errors || 'the date is too far in the past'::text;
        v_date := null;
      end if;
    elsif cardinality(v_errors) = 0 then
      v_errors := v_errors || 'the date is missing'::text;
    end if;

    v_amount := null;
    if v_row ->> 'amount_paise' is not null then
      if v_row ->> 'amount_paise' !~ '^-?[0-9]{1,16}$' then
        v_errors := v_errors || 'the amount is not valid'::text;
      else
        v_amount := (v_row ->> 'amount_paise')::bigint;
        if v_amount = 0 then
          v_errors := v_errors || 'the amount is zero'::text;
          v_amount := null;
        elsif abs(v_amount) > 1000000000000000 then
          v_errors := v_errors || 'the amount is too large'::text;
          v_amount := null;
        end if;
      end if;
    elsif cardinality(v_errors) = 0 then
      v_errors := v_errors || 'the amount is missing'::text;
    end if;

    v_description := nullif(left(btrim(regexp_replace(coalesce(v_row ->> 'description', ''), '[[:cntrl:]]', ' ', 'g')), 200), '');
    v_category_name := nullif(left(btrim(coalesce(v_row ->> 'category', '')), 60), '');

    v_kind := case
      when v_amount is null then 'skip'
      when v_amount < 0 then 'expense'
      when v_account.type = 'credit_card' then 'skip'
      else 'income'
    end;

    v_category_id := null;
    v_category_note := null;
    if v_category_name is not null and v_kind in ('expense', 'income') then
      v_category_id := private.match_category(p_workspace_id, v_kind::text::public.category_kind, v_category_name);
      if v_category_id is null then
        v_category_note := v_category_name;
      end if;
    end if;

    v_dup := null;
    v_dup_row := null;
    if cardinality(v_errors) > 0 then
      v_status := 'invalid';
      v_kind := 'skip';
    else
      select j.id into v_dup
      from public.ledger_entries l
      join public.journal_entries j on j.id = l.journal_id
      where l.workspace_id = p_workspace_id and l.account_id = p_account_id
        and j.status = 'posted' and j.event_type <> 'reversal'
        and j.effective_date = v_date and l.amount_paise = abs(v_amount)
        and l.side = case when v_amount < 0 then 'credit' else 'debit' end::public.ledger_side
      order by j.created_at
      limit 1;
      if v_dup is null then
        select r.row_no into v_dup_row from public.import_rows r
        where r.batch_id = v_id and r.status <> 'invalid'
          and r.effective_date = v_date and r.amount_paise = v_amount
        order by r.row_no
        limit 1;
      end if;
      v_status := case when v_dup is null and v_dup_row is null then 'ready' else 'duplicate' end;
    end if;

    insert into public.import_rows (batch_id, workspace_id, row_no, effective_date, amount_paise, description,
                                    category_id, category_note, kind, status, include, errors,
                                    duplicate_of, duplicate_of_row)
    values (v_id, p_workspace_id, v_row_no, v_date, v_amount, v_description,
            v_category_id, v_category_note, v_kind, v_status,
            v_status = 'ready' and v_kind <> 'skip', v_errors, v_dup, v_dup_row);
  end loop;

  perform private.write_audit_log(p_workspace_id, v_actor, 'import.created', 'import_batch', v_id,
    jsonb_build_object('rows', v_count, 'account_id', p_account_id));
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- update_import_rows: review choices on a draft batch.
-- p_changes: [{ "row_no": int, "kind": text, "category_id": uuid | null,
--               "counter_account_id": uuid | null, "include": bool }]
-- -----------------------------------------------------------------------------
create function public.update_import_rows(
  p_workspace_id uuid,
  p_batch_id uuid,
  p_changes jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_batch public.import_batches%rowtype;
  v_account public.accounts%rowtype;
  v_change jsonb;
  v_row public.import_rows%rowtype;
  v_kind public.import_row_kind;
  v_category uuid;
  v_counter uuid;
  v_include boolean;
  v_error text;
  v_count integer := 0;
begin
  select * into v_batch from public.import_batches
  where id = p_batch_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'import not found in this workspace' using errcode = '22023';
  end if;
  if v_batch.status <> 'draft' then
    raise exception 'this import can no longer be changed' using errcode = '22023';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) > 2000 then
    raise exception 'invalid changes' using errcode = '22023';
  end if;
  select * into v_account from public.accounts where id = v_batch.account_id;

  for v_change in select value from jsonb_array_elements(p_changes) loop
    if jsonb_typeof(v_change) <> 'object' or coalesce(v_change ->> 'row_no', '') !~ '^[0-9]{1,6}$'
       or v_change ->> 'kind' is null or jsonb_typeof(v_change -> 'include') <> 'boolean' then
      raise exception 'invalid change' using errcode = '22023';
    end if;
    select * into v_row from public.import_rows
    where batch_id = p_batch_id and row_no = (v_change ->> 'row_no')::integer;
    if not found then
      raise exception 'row % is not in this import', v_change ->> 'row_no' using errcode = '22023';
    end if;

    v_kind := (v_change ->> 'kind')::public.import_row_kind;
    v_category := (v_change ->> 'category_id')::uuid;
    v_counter := (v_change ->> 'counter_account_id')::uuid;
    v_include := (v_change ->> 'include')::boolean;

    if v_row.status = 'invalid' then
      if v_include or v_kind <> 'skip' then
        raise exception 'row % is invalid and cannot be imported', v_row.row_no using errcode = '22023';
      end if;
      continue;
    end if;
    if v_kind = 'skip' then
      v_include := false;
      v_category := null;
      v_counter := null;
    end if;
    v_error := private.import_choice_error(p_workspace_id, v_account, v_row.amount_paise, v_kind, v_category, v_counter);
    if v_error is not null then
      raise exception 'row %: %', v_row.row_no, v_error using errcode = '22023';
    end if;

    update public.import_rows
    set kind = v_kind, category_id = v_category, counter_account_id = v_counter, include = v_include,
        category_note = case when v_kind in ('expense', 'income') and v_category is null then category_note end
    where batch_id = p_batch_id and row_no = v_row.row_no;
    v_count := v_count + 1;
  end loop;

  update public.import_batches set updated_at = now() where id = p_batch_id;
  return v_count;
end;
$$;

-- -----------------------------------------------------------------------------
-- commit_import: posts every included row, all or nothing (Q5 (a)).
-- -----------------------------------------------------------------------------
create function public.commit_import(
  p_workspace_id uuid,
  p_batch_id uuid,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_batch public.import_batches%rowtype;
  v_account public.accounts%rowtype;
  v_row public.import_rows%rowtype;
  v_key text;
  v_amount bigint;
  v_error text;
  v_journal uuid;
  v_state text;
  v_message text;
  v_imported integer := 0;
  v_skipped integer;
  v_rejected integer;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'idempotency key must be 8 to 100 characters' using errcode = '22023';
  end if;
  select * into v_batch from public.import_batches
  where id = p_batch_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'import not found in this workspace' using errcode = '22023';
  end if;
  if v_batch.status in ('committed', 'reversed') and v_batch.commit_key = p_idempotency_key then
    return p_batch_id;
  end if;
  if v_batch.status <> 'draft' then
    raise exception 'this import has already been imported or cancelled' using errcode = '22023';
  end if;
  if not exists (select 1 from public.import_rows where batch_id = p_batch_id and include) then
    raise exception 'choose at least one row to import' using errcode = '22023';
  end if;

  v_account := private.posting_account(p_workspace_id, v_batch.account_id, private.import_account_types(), 'statement');

  for v_row in
    select * from public.import_rows where batch_id = p_batch_id and include order by row_no
  loop
    v_key := 'import:' || p_batch_id::text || ':' || v_row.row_no::text;
    v_amount := abs(v_row.amount_paise);
    begin
      v_error := private.import_choice_error(p_workspace_id, v_account, v_row.amount_paise, v_row.kind,
                                             v_row.category_id, v_row.counter_account_id);
      if v_error is not null then
        raise exception '%', v_error using errcode = '22023';
      end if;

      if v_row.kind = 'expense' then
        v_journal := public.record_expense(p_workspace_id, v_account.id, v_amount, v_row.effective_date,
                                           v_row.description, v_key, null, v_row.category_id);
      elsif v_row.kind = 'income' then
        v_journal := public.record_income(p_workspace_id, v_account.id, v_amount, v_row.effective_date,
                                          v_row.description, v_key, v_row.category_id);
      elsif v_account.type = 'credit_card' then
        v_journal := public.pay_credit_card(p_workspace_id, v_row.counter_account_id, v_account.id, v_amount,
                                            v_row.effective_date, v_row.description, v_key);
      elsif v_row.amount_paise < 0 then
        if exists (select 1 from public.accounts where id = v_row.counter_account_id and type = 'credit_card') then
          v_journal := public.pay_credit_card(p_workspace_id, v_account.id, v_row.counter_account_id, v_amount,
                                              v_row.effective_date, v_row.description, v_key);
        else
          v_journal := public.record_transfer(p_workspace_id, v_account.id, v_row.counter_account_id, v_amount,
                                              v_row.effective_date, v_row.description, v_key);
        end if;
      else
        v_journal := public.record_transfer(p_workspace_id, v_row.counter_account_id, v_account.id, v_amount,
                                            v_row.effective_date, v_row.description, v_key);
      end if;
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
      raise exception 'row %: %', v_row.row_no, v_message using errcode = v_state;
    end;

    update public.import_rows set journal_id = v_journal
    where batch_id = p_batch_id and row_no = v_row.row_no;
    v_imported := v_imported + 1;
  end loop;

  select count(*) filter (where status = 'invalid'), count(*) filter (where status <> 'invalid' and not include)
    into v_rejected, v_skipped
  from public.import_rows where batch_id = p_batch_id;

  update public.import_batches
  set status = 'committed', commit_key = p_idempotency_key, committed_by = v_actor, committed_at = now(),
      imported_count = v_imported, skipped_count = v_skipped, rejected_count = v_rejected
  where id = p_batch_id;

  insert into public.account_import_mappings (account_id, workspace_id, mapping, updated_at)
  values (v_batch.account_id, p_workspace_id, v_batch.mapping, now())
  on conflict (account_id) do update set mapping = excluded.mapping, updated_at = excluded.updated_at;

  perform private.write_audit_log(p_workspace_id, v_actor, 'import.committed', 'import_batch', p_batch_id,
    jsonb_build_object('imported', v_imported, 'skipped', v_skipped, 'rejected', v_rejected));
  return p_batch_id;
end;
$$;

-- Cancels a draft; its rows are deleted at once (they are no longer needed).
create function public.cancel_import(p_workspace_id uuid, p_batch_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_status public.import_status;
begin
  select status into v_status from public.import_batches
  where id = p_batch_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'import not found in this workspace' using errcode = '22023';
  end if;
  if v_status = 'cancelled' then
    return;
  end if;
  if v_status <> 'draft' then
    raise exception 'only an import that has not been imported yet can be cancelled' using errcode = '22023';
  end if;
  delete from public.import_rows where batch_id = p_batch_id;
  update public.import_batches set status = 'cancelled' where id = p_batch_id;
  perform private.write_audit_log(p_workspace_id, v_actor, 'import.cancelled', 'import_batch', p_batch_id, '{}'::jsonb);
end;
$$;

-- Deletes drafts and cancelled batches older than 7 days (ADR 0008 §4).
create function public.purge_stale_imports(p_workspace_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  delete from public.import_batches
  where workspace_id = p_workspace_id and status in ('draft', 'cancelled')
    and created_at < now() - interval '7 days';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- -----------------------------------------------------------------------------
-- reverse_import (Q6 (a)): reverses every still-posted journal of a batch in
-- one transaction. Same refusals as reverse_journal. Idempotent through
-- deterministic per-row keys and the batch status.
-- -----------------------------------------------------------------------------
create function public.reverse_import(
  p_workspace_id uuid,
  p_batch_id uuid,
  p_reason text,
  p_effective_date date default current_date
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_batch public.import_batches%rowtype;
  v_row record;
  v_count integer := 0;
begin
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'a reason is required to reverse an import' using errcode = '22023';
  end if;
  select * into v_batch from public.import_batches
  where id = p_batch_id and workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'import not found in this workspace' using errcode = '22023';
  end if;
  if v_batch.status = 'reversed' then
    return 0;
  end if;
  if v_batch.status <> 'committed' then
    raise exception 'only an imported batch can be reversed' using errcode = '22023';
  end if;

  for v_row in
    select r.row_no, r.journal_id from public.import_rows r
    join public.journal_entries j on j.id = r.journal_id
    where r.batch_id = p_batch_id and j.status = 'posted'
    order by r.row_no desc
  loop
    if exists (select 1 from public.journal_entries where refund_of = v_row.journal_id and status = 'posted') then
      raise exception 'row %: reverse the refunds of this transaction first', v_row.row_no using errcode = '22023';
    end if;
    perform private.post_reversal(
      p_workspace_id, v_row.journal_id, v_actor, p_reason,
      'import-reversal:' || p_batch_id::text || ':' || v_row.row_no::text, p_effective_date
    );
    v_count := v_count + 1;
  end loop;

  update public.import_batches set status = 'reversed', reversed_at = now() where id = p_batch_id;
  perform private.write_audit_log(p_workspace_id, v_actor, 'import.reversed', 'import_batch', p_batch_id,
    jsonb_build_object('reversed', v_count));
  return v_count;
end;
$$;

-- -----------------------------------------------------------------------------
-- RLS, realtime, grants
-- -----------------------------------------------------------------------------
alter table public.import_batches enable row level security;
alter table public.import_rows enable row level security;
alter table public.account_import_mappings enable row level security;

create policy "Active members read imports"
  on public.import_batches for select to authenticated
  using ((select private.is_active_member(workspace_id)));
create policy "Active members read import rows"
  on public.import_rows for select to authenticated
  using ((select private.is_active_member(workspace_id)));
create policy "Active members read import mappings"
  on public.account_import_mappings for select to authenticated
  using ((select private.is_active_member(workspace_id)));

create trigger import_batches_notify after insert or update on public.import_batches
  for each row execute function private.notify_workspace_change();

revoke all on table public.import_batches, public.import_rows, public.account_import_mappings
  from public, anon, authenticated;
grant select on table public.import_batches, public.import_rows, public.account_import_mappings
  to authenticated;

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_active_member(uuid) to authenticated;
grant execute on function private.has_workspace_role(uuid, public.workspace_role[]) to authenticated;
grant execute on function private.workspace_topic_allowed(text) to authenticated;

revoke all on function
  public.create_import(uuid, uuid, text, text, jsonb, jsonb, text),
  public.update_import_rows(uuid, uuid, jsonb),
  public.commit_import(uuid, uuid, text),
  public.cancel_import(uuid, uuid),
  public.purge_stale_imports(uuid),
  public.reverse_import(uuid, uuid, text, date)
  from public, anon, authenticated;

grant execute on function
  public.create_import(uuid, uuid, text, text, jsonb, jsonb, text),
  public.update_import_rows(uuid, uuid, jsonb),
  public.commit_import(uuid, uuid, text),
  public.cancel_import(uuid, uuid),
  public.purge_stale_imports(uuid),
  public.reverse_import(uuid, uuid, text, date)
  to authenticated;
