-- =============================================================================
-- Phase 1: identity, workspaces, memberships, audit log, RLS.
--
-- Security model (docs/SECURITY.md, docs/DATABASE_SCHEMA.md §1, §10):
--   * Every table has RLS enabled. Grants are explicit and minimal.
--   * Clients can READ their own profile and the workspaces/memberships where
--     they are an active member. Clients cannot write workspaces, memberships,
--     or audit logs directly; those changes happen only inside trusted
--     SECURITY DEFINER functions (Personal provisioning now, shared-workspace
--     management in Phase 4).
--   * Workspace invariants are enforced in the database, not only in app code.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Private schema: helper functions and internal tables. Not exposed by the API.
-- `authenticated` needs USAGE only so RLS policies can call the helpers.
-- -----------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- -----------------------------------------------------------------------------
-- Enumerations
-- -----------------------------------------------------------------------------
create type public.workspace_type as enum ('personal', 'duo', 'group');
create type public.workspace_role as enum ('owner', 'admin', 'member');
create type public.workspace_status as enum ('active', 'closed');
create type public.membership_status as enum ('active', 'removed');

-- -----------------------------------------------------------------------------
-- Generic helpers
-- -----------------------------------------------------------------------------
create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- profiles: one row per auth user. Private to that user.
-- -----------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text
    constraint profiles_display_name_valid
    check (display_name is null or (char_length(display_name) between 1 and 80 and display_name = btrim(display_name))),
  avatar_path text
    constraint profiles_avatar_path_length check (avatar_path is null or char_length(avatar_path) <= 512),
  timezone text not null default 'Asia/Kolkata',
  preferences jsonb not null default '{}'::jsonb
    constraint profiles_preferences_is_object check (jsonb_typeof(preferences) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profiles is 'User profile and preferences. Readable and editable only by the user.';

create function private.validate_profile_timezone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'invalid timezone' using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger profiles_validate_timezone
  before insert or update of timezone on public.profiles
  for each row execute function private.validate_profile_timezone();

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- workspaces: the primary security boundary.
-- -----------------------------------------------------------------------------
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  type public.workspace_type not null,
  name text not null
    constraint workspaces_name_valid check (char_length(name) between 1 and 100 and name = btrim(name)),
  -- Financial history must never disappear with a user; account deletion is a
  -- dedicated, documented workflow (later phase), so deletes are restricted.
  owner_id uuid not null references auth.users (id) on delete restrict,
  currency text not null default 'INR'
    constraint workspaces_currency_inr check (currency = 'INR'),
  status public.workspace_status not null default 'active',
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workspaces_closed_at_matches_status check ((status = 'closed') = (closed_at is not null))
);

comment on table public.workspaces is 'Personal, Duo, and Group workspaces. Access requires active membership.';

-- Exactly one Personal workspace per user (together with idempotent provisioning).
create unique index workspaces_one_personal_per_owner
  on public.workspaces (owner_id) where type = 'personal';
create index workspaces_owner_id_idx on public.workspaces (owner_id);

create function private.guard_workspace_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.type is distinct from old.type then
    raise exception 'workspace type cannot change' using errcode = '23514';
  end if;
  if old.type = 'personal' and new.owner_id is distinct from old.owner_id then
    raise exception 'personal workspace ownership cannot be transferred' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger workspaces_guard_update
  before update on public.workspaces
  for each row execute function private.guard_workspace_update();

create trigger workspaces_set_updated_at
  before update on public.workspaces
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- workspace_members: membership with role and lifecycle. Rows are never
-- deleted; removal sets status = 'removed' so attribution history survives.
-- -----------------------------------------------------------------------------
create table public.workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  user_id uuid not null references auth.users (id) on delete restrict,
  role public.workspace_role not null,
  status public.membership_status not null default 'active',
  joined_at timestamptz not null default now(),
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workspace_members_removed_at_matches_status
    check ((status = 'removed') = (removed_at is not null))
);

comment on table public.workspace_members is 'Workspace membership. Removal is a status change; history is preserved.';

create unique index workspace_members_one_active_per_user
  on public.workspace_members (workspace_id, user_id) where status = 'active';
create unique index workspace_members_one_active_owner
  on public.workspace_members (workspace_id) where status = 'active' and role = 'owner';
create index workspace_members_active_user_idx
  on public.workspace_members (user_id, workspace_id) where status = 'active';

-- Row-level membership rules. Runs for every insert/update, including those
-- made by SECURITY DEFINER functions and the service role.
create function private.guard_workspace_member()
returns trigger
language plpgsql
-- SECURITY DEFINER: invariants must see every row regardless of the caller's RLS
-- visibility, otherwise counts (e.g. the Duo limit) could be evaluated on a
-- filtered subset.
security definer
set search_path = ''
as $$
declare
  v_workspace public.workspaces%rowtype;
  v_active_count integer;
begin
  if tg_op = 'UPDATE' then
    if new.workspace_id is distinct from old.workspace_id or new.user_id is distinct from old.user_id then
      raise exception 'membership workspace and user cannot change' using errcode = '23514';
    end if;
    if old.status = 'removed' and new.status = 'active' then
      raise exception 'removed membership cannot be reactivated; create a new membership' using errcode = '23514';
    end if;
  end if;

  -- Lock the workspace row so concurrent membership changes serialize
  -- (prevents two simultaneous joins exceeding the Duo limit).
  select * into v_workspace from public.workspaces where id = new.workspace_id for update;
  if not found then
    raise exception 'workspace not found' using errcode = '23503';
  end if;

  if new.status = 'active' then
    if v_workspace.status = 'closed' and (tg_op = 'INSERT' or old.status <> 'active') then
      raise exception 'cannot add members to a closed workspace' using errcode = '23514';
    end if;

    if v_workspace.type = 'personal'
       and (new.user_id <> v_workspace.owner_id or new.role <> 'owner') then
      raise exception 'personal workspace has exactly one member: its owner' using errcode = '23514';
    end if;

    if new.role = 'owner' and new.user_id <> v_workspace.owner_id then
      raise exception 'owner membership must match workspace owner' using errcode = '23514';
    end if;

    if v_workspace.type = 'duo' then
      select count(*) into v_active_count
      from public.workspace_members
      where workspace_id = new.workspace_id and status = 'active' and id <> new.id;
      if v_active_count >= 2 then
        raise exception 'duo workspace cannot have more than two active members' using errcode = '23514';
      end if;
    end if;
  end if;

  return new;
end;
$$;

create trigger workspace_members_guard
  before insert or update on public.workspace_members
  for each row execute function private.guard_workspace_member();

create trigger workspace_members_set_updated_at
  before update on public.workspace_members
  for each row execute function private.set_updated_at();

-- Owner consistency, checked at COMMIT so ownership transfer (Phase 4) can
-- update the workspace and memberships in any order inside one transaction:
-- every workspace has exactly one active owner membership, for owner_id.
create function private.check_workspace_owner_consistency()
returns trigger
language plpgsql
-- SECURITY DEFINER: invariants must see every row regardless of the caller's RLS
-- visibility, otherwise counts (e.g. the Duo limit) could be evaluated on a
-- filtered subset.
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid;
  v_owner_id uuid;
  v_matching integer;
begin
  if tg_table_name = 'workspaces' then
    v_workspace_id := new.id;
  else
    v_workspace_id := coalesce(new.workspace_id, old.workspace_id);
  end if;

  select owner_id into v_owner_id from public.workspaces where id = v_workspace_id;
  if not found then
    return null;
  end if;

  select count(*) into v_matching
  from public.workspace_members
  where workspace_id = v_workspace_id
    and status = 'active'
    and role = 'owner'
    and user_id = v_owner_id;

  if v_matching <> 1 then
    raise exception 'workspace % must have exactly one active owner membership matching owner_id', v_workspace_id
      using errcode = '23514';
  end if;
  return null;
end;
$$;

create constraint trigger workspaces_owner_consistency
  after insert or update of owner_id on public.workspaces
  deferrable initially deferred
  for each row execute function private.check_workspace_owner_consistency();

create constraint trigger workspace_members_owner_consistency
  after insert or update or delete on public.workspace_members
  deferrable initially deferred
  for each row execute function private.check_workspace_owner_consistency();

-- -----------------------------------------------------------------------------
-- audit_logs: append-only. Store identifiers and safe metadata only; never
-- secrets, tokens, or full financial payloads (docs/SECURITY.md §8).
-- -----------------------------------------------------------------------------
create table public.audit_logs (
  id bigint generated always as identity primary key,
  workspace_id uuid references public.workspaces (id) on delete restrict,
  -- No FK: attribution must survive future account anonymisation.
  actor_id uuid,
  action text not null
    constraint audit_logs_action_format check (action ~ '^[a-z_]+(\.[a-z_]+)+$'),
  entity_type text not null
    constraint audit_logs_entity_type_format check (entity_type ~ '^[a-z_]+$'),
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb
    constraint audit_logs_metadata_is_object check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

comment on table public.audit_logs is 'Append-only audit trail. Written only by trusted database functions.';

create index audit_logs_workspace_created_idx on public.audit_logs (workspace_id, created_at desc);

create function private.prevent_audit_log_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit logs are append-only' using errcode = '42501';
end;
$$;

create trigger audit_logs_immutable
  before update or delete on public.audit_logs
  for each row execute function private.prevent_audit_log_mutation();

create trigger audit_logs_no_truncate
  before truncate on public.audit_logs
  for each statement execute function private.prevent_audit_log_mutation();

create function private.write_audit_log(
  p_workspace_id uuid,
  p_actor_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_logs (workspace_id, actor_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, p_actor_id, p_action, p_entity_type, p_entity_id, coalesce(p_metadata, '{}'::jsonb));
$$;

-- -----------------------------------------------------------------------------
-- Authorization helpers used by RLS policies. SECURITY DEFINER avoids
-- recursive RLS evaluation on workspace_members; they only ever answer
-- questions about the calling user (auth.uid()).
-- -----------------------------------------------------------------------------
create function private.is_active_member(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspace_members m
    where m.workspace_id = p_workspace_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  );
$$;

create function private.has_workspace_role(p_workspace_id uuid, p_roles public.workspace_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspace_members m
    where m.workspace_id = p_workspace_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
      and m.role = any (p_roles)
  );
$$;

-- -----------------------------------------------------------------------------
-- Personal workspace provisioning (idempotent).
-- -----------------------------------------------------------------------------
create function private.provision_personal_workspace(p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid;
  v_member_id uuid;
begin
  if p_user_id is null then
    raise exception 'user id is required' using errcode = '22004';
  end if;

  insert into public.profiles (id) values (p_user_id) on conflict (id) do nothing;

  select id into v_workspace_id
  from public.workspaces
  where owner_id = p_user_id and type = 'personal';
  if v_workspace_id is not null then
    return v_workspace_id;
  end if;

  insert into public.workspaces (type, name, owner_id)
  values ('personal', 'Personal', p_user_id)
  on conflict (owner_id) where type = 'personal' do nothing
  returning id into v_workspace_id;

  if v_workspace_id is null then
    -- A concurrent call provisioned it first.
    select id into v_workspace_id
    from public.workspaces
    where owner_id = p_user_id and type = 'personal';
    return v_workspace_id;
  end if;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_workspace_id, p_user_id, 'owner')
  returning id into v_member_id;

  perform private.write_audit_log(
    v_workspace_id, p_user_id, 'workspace.provisioned', 'workspace', v_workspace_id,
    jsonb_build_object('type', 'personal')
  );
  perform private.write_audit_log(
    v_workspace_id, p_user_id, 'membership.created', 'workspace_member', v_member_id,
    jsonb_build_object('role', 'owner')
  );

  return v_workspace_id;
end;
$$;

-- Runs when Supabase Auth creates a user.
create function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_display_name text := nullif(btrim(left(btrim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), 80)), '');
begin
  insert into public.profiles (id, display_name)
  values (new.id, v_display_name)
  on conflict (id) do nothing;

  perform private.provision_personal_workspace(new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_auth_user();

-- Callable by a signed-in user as a safety net; always acts on auth.uid().
create function public.ensure_personal_workspace()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  return private.provision_personal_workspace(v_user_id);
end;
$$;

comment on function public.ensure_personal_workspace() is
  'Idempotently provisions the caller''s Personal workspace and returns its id.';

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.audit_logs enable row level security;

create policy "Users read their own profile"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

create policy "Users update their own profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "Active members read their workspaces"
  on public.workspaces for select to authenticated
  using ((select private.is_active_member(id)));

create policy "Active members read memberships of their workspaces"
  on public.workspace_members for select to authenticated
  using ((select private.is_active_member(workspace_id)));

create policy "Owners and admins read workspace audit logs"
  on public.audit_logs for select to authenticated
  using (
    workspace_id is not null
    and (select private.has_workspace_role(workspace_id, array['owner', 'admin']::public.workspace_role[]))
  );

-- -----------------------------------------------------------------------------
-- Grants. Supabase grants broad default privileges on public; replace them
-- with the minimum required. No INSERT/UPDATE/DELETE on workspaces,
-- memberships, or audit logs for API roles.
-- -----------------------------------------------------------------------------
revoke all on table public.profiles, public.workspaces, public.workspace_members, public.audit_logs
  from public, anon, authenticated;

grant select on table public.profiles, public.workspaces, public.workspace_members, public.audit_logs
  to authenticated;
grant update (display_name, timezone, preferences) on table public.profiles to authenticated;

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_active_member(uuid) to authenticated;
grant execute on function private.has_workspace_role(uuid, public.workspace_role[]) to authenticated;

revoke all on function public.ensure_personal_workspace() from public, anon, authenticated;
grant execute on function public.ensure_personal_workspace() to authenticated;
