-- =============================================================================
-- Phase 3: categories, refunds, transaction listing, and ledger-based reports.
--
--   * Categories: system (shared, read-only, workspace_id IS NULL) or custom
--     per workspace; one level of subcategories. Income/expense ledger lines
--     may carry a category whose kind matches the line and whose scope is
--     system or the line's own workspace.
--   * Refunds link to the original expense, restore its funding account (or
--     reduce the card liability), reduce the same category, and can never
--     exceed the amount still refundable.
--   * `transactions` is a view over journals (no duplicated financial data).
--   * Reports are computed from income/expense ledger lines only, so
--     transfers, card bill payments, loan principal and investment principal
--     are excluded by construction; refunds and reversals net out.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Categories
-- -----------------------------------------------------------------------------
create type public.category_kind as enum ('income', 'expense');

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces (id) on delete restrict,
  slug text
    constraint categories_slug_format check (slug is null or slug ~ '^[a-z0-9_]{2,40}$'),
  name text not null
    constraint categories_name_valid check (char_length(name) between 1 and 60 and name = btrim(name)),
  kind public.category_kind not null,
  parent_id uuid references public.categories (id) on delete restrict,
  status public.account_status not null default 'active',
  archived_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint categories_system_has_slug check ((workspace_id is null) = (slug is not null)),
  constraint categories_system_has_no_creator check ((workspace_id is null) = (created_by is null)),
  constraint categories_archived_at_matches_status check ((status = 'archived') = (archived_at is not null))
);

comment on table public.categories is
  'Income/expense categories. workspace_id NULL = system category shared by all workspaces.';

create unique index categories_slug_unique on public.categories (slug) where slug is not null;
create unique index categories_system_name_unique
  on public.categories (kind, lower(name), coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where workspace_id is null;
create unique index categories_workspace_name_unique
  on public.categories (workspace_id, kind, lower(name), coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where workspace_id is not null and status = 'active';
create index categories_workspace_idx on public.categories (workspace_id, kind);

create function private.guard_category()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parent public.categories%rowtype;
begin
  if tg_op = 'UPDATE' then
    if new.workspace_id is distinct from old.workspace_id or new.kind is distinct from old.kind
       or new.parent_id is distinct from old.parent_id or new.slug is distinct from old.slug then
      raise exception 'category scope, kind and parent cannot change' using errcode = '23514';
    end if;
    if old.status = 'archived' and new.status = 'active' then
      raise exception 'archived categories cannot be reactivated' using errcode = '23514';
    end if;
    return new;
  end if;

  if new.parent_id is not null then
    select * into v_parent from public.categories where id = new.parent_id;
    if not found then
      raise exception 'parent category not found' using errcode = '23503';
    end if;
    if v_parent.parent_id is not null then
      raise exception 'subcategories cannot have subcategories' using errcode = '23514';
    end if;
    if v_parent.kind <> new.kind then
      raise exception 'subcategory kind must match its parent' using errcode = '23514';
    end if;
    if v_parent.workspace_id is not null and v_parent.workspace_id is distinct from new.workspace_id then
      raise exception 'parent category belongs to another workspace' using errcode = '23514';
    end if;
    if v_parent.workspace_id is null and new.workspace_id is null then
      null; -- system subcategory of a system category
    end if;
    if v_parent.status <> 'active' then
      raise exception 'parent category is archived' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger categories_guard
  before insert or update on public.categories
  for each row execute function private.guard_category();

create trigger categories_set_updated_at
  before update on public.categories
  for each row execute function private.set_updated_at();

-- System categories (India-centric defaults; workspaces add their own).
insert into public.categories (slug, name, kind) values
  ('food_dining', 'Food & dining', 'expense'),
  ('groceries', 'Groceries', 'expense'),
  ('transport', 'Transport', 'expense'),
  ('fuel', 'Fuel', 'expense'),
  ('rent', 'Rent', 'expense'),
  ('utilities', 'Utilities', 'expense'),
  ('mobile_internet', 'Mobile & internet', 'expense'),
  ('shopping', 'Shopping', 'expense'),
  ('health', 'Health & medical', 'expense'),
  ('education', 'Education', 'expense'),
  ('entertainment', 'Entertainment', 'expense'),
  ('travel', 'Travel', 'expense'),
  ('personal_care', 'Personal care', 'expense'),
  ('household', 'Household', 'expense'),
  ('insurance', 'Insurance', 'expense'),
  ('gifts_donations', 'Gifts & donations', 'expense'),
  ('taxes', 'Taxes', 'expense'),
  ('fees_charges', 'Fees & charges', 'expense'),
  ('interest_paid', 'Interest paid', 'expense'),
  ('other_expense', 'Other expense', 'expense'),
  ('salary', 'Salary', 'income'),
  ('business', 'Business income', 'income'),
  ('freelance', 'Freelance', 'income'),
  ('interest_earned', 'Interest earned', 'income'),
  ('dividends', 'Dividends', 'income'),
  ('rental_income', 'Rental income', 'income'),
  ('gifts_received', 'Gifts received', 'income'),
  ('other_income', 'Other income', 'income');

alter table public.categories enable row level security;

create policy "System categories and own workspace categories are readable"
  on public.categories for select to authenticated
  using (workspace_id is null or (select private.is_active_member(workspace_id)));

-- -----------------------------------------------------------------------------
-- Ledger: categories on income/expense lines; refunds on journals.
-- -----------------------------------------------------------------------------
alter table public.ledger_entries
  add column category_id uuid references public.categories (id) on delete restrict;
alter table public.ledger_entries
  add constraint ledger_entries_category_nominal_only
  check (category_id is null or nominal in ('income', 'expense'));
create index ledger_entries_category_idx on public.ledger_entries (category_id) where category_id is not null;

create function private.validate_ledger_category()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_category public.categories%rowtype;
  v_event public.journal_event_type;
begin
  if new.category_id is null then
    return new;
  end if;
  select * into v_category from public.categories where id = new.category_id;
  if not found then
    raise exception 'category not found' using errcode = '22023';
  end if;
  if v_category.kind::text <> new.nominal::text then
    raise exception 'category kind (%) must match the line (%)', v_category.kind, new.nominal using errcode = '22023';
  end if;
  if v_category.workspace_id is not null and v_category.workspace_id <> new.workspace_id then
    raise exception 'category is not available in this workspace' using errcode = '22023';
  end if;
  if v_category.status <> 'active' then
    select event_type into v_event from public.journal_entries where id = new.journal_id;
    if v_event is distinct from 'reversal' then
      raise exception 'category is archived' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

create trigger ledger_entries_validate_category
  before insert on public.ledger_entries
  for each row execute function private.validate_ledger_category();

alter table public.journal_entries add column refund_of uuid;
alter table public.journal_entries
  add constraint journal_entries_refund_of_fkey
  foreign key (workspace_id, refund_of) references public.journal_entries (workspace_id, id);
alter table public.journal_entries
  add constraint journal_entries_refund_link check ((event_type = 'refund') = (refund_of is not null));
create index journal_entries_refund_of_idx on public.journal_entries (refund_of) where refund_of is not null;

-- refund_of joins the immutable column set.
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
         new.payment_instrument_id, new.reversal_of, new.refund_of, new.reason, new.idempotency_key,
         new.created_by, new.created_at)
        is distinct from
        (old.id, old.workspace_id, old.effective_date, old.description, old.event_type,
         old.payment_instrument_id, old.reversal_of, old.refund_of, old.reason, old.idempotency_key,
         old.created_by, old.created_at) then
    raise exception 'posted journals are immutable except for being marked reversed' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Posting core: lines may carry category_id; journals may be refunds.
-- Old signatures are dropped first (callers are PL/pgSQL, resolved at runtime).
-- -----------------------------------------------------------------------------
drop function private.post_journal(uuid, uuid, date, text, public.journal_event_type, jsonb, text, text, uuid, uuid, boolean);
drop function private.line(public.ledger_side, bigint, uuid, public.ledger_nominal);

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
  p_refund_of uuid default null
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
      reversal_of, refund_of, reason, idempotency_key, created_by
    ) values (
      p_workspace_id, p_effective_date, v_description, p_event_type, p_payment_instrument_id,
      p_reversal_of, p_refund_of, v_reason, p_idempotency_key, p_actor_id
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
      workspace_id, journal_id, line_no, account_id, nominal, category_id, side, amount_paise
    ) values (
      p_workspace_id, v_journal_id, v_line_no, v_account_id, v_nominal, v_category_id, v_side, v_amount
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

create function private.line(
  p_side public.ledger_side,
  p_amount bigint,
  p_account_id uuid default null,
  p_nominal public.ledger_nominal default null,
  p_category_id uuid default null
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'side', p_side, 'amount_paise', p_amount::text,
    'account_id', p_account_id, 'nominal', p_nominal, 'category_id', p_category_id
  ));
$$;

-- -----------------------------------------------------------------------------
-- Income / expense now accept an optional category.
-- -----------------------------------------------------------------------------
drop function public.record_income(uuid, uuid, bigint, date, text, text);
drop function public.record_expense(uuid, uuid, bigint, date, text, text, uuid);

create function public.record_income(
  p_workspace_id uuid,
  p_account_id uuid,
  p_amount_paise bigint,
  p_effective_date date,
  p_description text,
  p_idempotency_key text,
  p_category_id uuid default null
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
      private.line('credit', p_amount_paise, null, 'income', p_category_id)),
    p_idempotency_key
  );
end;
$$;

create function public.record_expense(
  p_workspace_id uuid,
  p_funding_account_id uuid,
  p_amount_paise bigint,
  p_effective_date date,
  p_description text,
  p_idempotency_key text,
  p_payment_instrument_id uuid default null,
  p_category_id uuid default null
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
      private.line('debit', p_amount_paise, null, 'expense', p_category_id),
      private.line('credit', p_amount_paise, p_funding_account_id)),
    p_idempotency_key,
    null, null, p_payment_instrument_id
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Refunds
-- -----------------------------------------------------------------------------
-- Amount of an expense journal still refundable (original minus active refunds).
create function private.refundable_remaining(p_journal_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce((select sum(l.amount_paise) from public.ledger_entries l
              where l.journal_id = p_journal_id and l.nominal = 'expense' and l.side = 'debit'), 0)::bigint
    - coalesce((select sum(l.amount_paise)
                from public.journal_entries r
                join public.ledger_entries l on l.journal_id = r.id
                where r.refund_of = p_journal_id and r.status = 'posted'
                  and l.nominal = 'expense' and l.side = 'credit'), 0)::bigint;
$$;

-- Refund (part of) an expense or credit-card purchase. Restores the original
-- funding account (Dr asset, or Dr card to reduce the liability) and reduces
-- the same expense category (Cr expense). Any active member may refund.
create function public.record_refund(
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
  v_existing uuid;
begin
  perform private.assert_amount(p_amount_paise);

  select id into v_existing from public.journal_entries
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    return private.post_journal(
      p_workspace_id, v_actor, p_effective_date, p_description, 'refund', '[]'::jsonb, p_idempotency_key
    );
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

-- Reversal now copies categories and refuses to orphan active refunds.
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

-- -----------------------------------------------------------------------------
-- Category management (owners and admins).
-- -----------------------------------------------------------------------------
create function public.create_category(
  p_workspace_id uuid,
  p_name text,
  p_kind public.category_kind,
  p_parent_id uuid default null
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
  insert into public.categories (workspace_id, name, kind, parent_id, created_by)
  values (p_workspace_id, btrim(p_name), p_kind, p_parent_id, v_actor)
  returning id into v_id;
  perform private.write_audit_log(
    p_workspace_id, v_actor, 'category.created', 'category', v_id, jsonb_build_object('kind', p_kind)
  );
  return v_id;
end;
$$;

create function public.archive_category(p_workspace_id uuid, p_category_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
begin
  update public.categories
  set status = 'archived', archived_at = now()
  where (id = p_category_id or parent_id = p_category_id)
    and workspace_id = p_workspace_id and status = 'active';
  if not found then
    raise exception 'active custom category not found in this workspace' using errcode = '22023';
  end if;
  perform private.write_audit_log(
    p_workspace_id, v_actor, 'category.archived', 'category', p_category_id, '{}'::jsonb
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Transaction listing: one row per journal. amount_paise is the journal total
-- (sum of debits) as text. Respects caller RLS.
-- -----------------------------------------------------------------------------
create view public.transactions
with (security_invoker = true)
as
select
  j.id,
  j.workspace_id,
  j.effective_date,
  j.created_at,
  j.description,
  j.event_type,
  j.status,
  j.reason,
  j.reversal_of,
  j.reversed_by,
  j.refund_of,
  j.payment_instrument_id,
  j.created_by,
  totals.amount_paise::text as amount_paise,
  totals.account_ids,
  totals.category_id
from public.journal_entries j
cross join lateral (
  select
    sum(l.amount_paise) filter (where l.side = 'debit') as amount_paise,
    coalesce(array_agg(distinct l.account_id) filter (where l.account_id is not null), '{}') as account_ids,
    (array_agg(l.category_id order by l.line_no) filter (where l.category_id is not null))[1] as category_id
  from public.ledger_entries l
  where l.journal_id = j.id
) totals;

comment on view public.transactions is
  'One row per journal for listing/search. amount_paise = journal total (text).';

-- -----------------------------------------------------------------------------
-- Reports (SECURITY INVOKER: RLS of the caller applies; other workspaces
-- simply return no rows). Amounts as text.
-- -----------------------------------------------------------------------------
create function public.cash_flow_by_month(p_workspace_id uuid, p_from date, p_to date)
returns table (month date, income_paise text, expense_paise text)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    date_trunc('month', j.effective_date)::date as month,
    coalesce(sum(case when l.nominal = 'income'
                      then case l.side when 'credit' then l.amount_paise else -l.amount_paise end end), 0)::text,
    coalesce(sum(case when l.nominal = 'expense'
                      then case l.side when 'debit' then l.amount_paise else -l.amount_paise end end), 0)::text
  from public.journal_entries j
  join public.ledger_entries l on l.journal_id = j.id
  where j.workspace_id = p_workspace_id
    and j.effective_date between p_from and p_to
    and l.nominal in ('income', 'expense')
  group by 1
  order by 1;
$$;

create function public.totals_by_category(
  p_workspace_id uuid,
  p_from date,
  p_to date,
  p_kind public.category_kind default 'expense'
)
returns table (category_id uuid, category_name text, parent_id uuid, amount_paise text)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    l.category_id,
    c.name,
    c.parent_id,
    sum(case when (l.nominal = 'expense') = (l.side = 'debit') then l.amount_paise else -l.amount_paise end)::text
  from public.journal_entries j
  join public.ledger_entries l on l.journal_id = j.id
  left join public.categories c on c.id = l.category_id
  where j.workspace_id = p_workspace_id
    and j.effective_date between p_from and p_to
    and l.nominal::text = p_kind::text
  group by l.category_id, c.name, c.parent_id
  having sum(case when (l.nominal = 'expense') = (l.side = 'debit') then l.amount_paise else -l.amount_paise end) <> 0
  order by sum(case when (l.nominal = 'expense') = (l.side = 'debit') then l.amount_paise else -l.amount_paise end) desc;
$$;

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
revoke all on table public.categories, public.transactions from public, anon, authenticated;
grant select on table public.categories, public.transactions to authenticated;

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_active_member(uuid) to authenticated;
grant execute on function private.has_workspace_role(uuid, public.workspace_role[]) to authenticated;

revoke all on function
  public.record_income(uuid, uuid, bigint, date, text, text, uuid),
  public.record_expense(uuid, uuid, bigint, date, text, text, uuid, uuid),
  public.record_refund(uuid, uuid, bigint, date, text, text),
  public.reverse_journal(uuid, uuid, text, text, date),
  public.create_category(uuid, text, public.category_kind, uuid),
  public.archive_category(uuid, uuid),
  public.cash_flow_by_month(uuid, date, date),
  public.totals_by_category(uuid, date, date, public.category_kind)
  from public, anon, authenticated;

grant execute on function
  public.record_income(uuid, uuid, bigint, date, text, text, uuid),
  public.record_expense(uuid, uuid, bigint, date, text, text, uuid, uuid),
  public.record_refund(uuid, uuid, bigint, date, text, text),
  public.reverse_journal(uuid, uuid, text, text, date),
  public.create_category(uuid, text, public.category_kind, uuid),
  public.archive_category(uuid, uuid),
  public.cash_flow_by_month(uuid, date, date),
  public.totals_by_category(uuid, date, date, public.category_kind)
  to authenticated;
