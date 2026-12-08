-- =============================================================================
-- Phase 4 (ADR 0005): Duo and Group workspaces, member management, invitations.
--
--   * Every write is a SECURITY DEFINER RPC that checks the caller's role,
--     writes an audit entry, and is the only path to change workspaces,
--     memberships or invitations. API roles still have no write grants.
--   * Role changes and removals act only on members of strictly lower rank,
--     never on oneself; nobody can grant 'owner' (ownership moves only via
--     transfer_ownership). This is the database guarantee against escalation.
--   * Invitation tokens are generated here, returned once, and stored only
--     as sha256 hashes. They are single-use and expire after 7 days.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create function private.role_rank(p_role public.workspace_role)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_role when 'owner' then 3 when 'admin' then 2 else 1 end;
$$;

-- The caller's user id, if signed in with a confirmed email address.
create function private.require_confirmed_user()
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
  if not exists (select 1 from auth.users where id = v_user_id and email_confirmed_at is not null) then
    raise exception 'confirm your email address first' using errcode = '42501';
  end if;
  return v_user_id;
end;
$$;

-- The caller's role in an active workspace (raises like require_workspace_role).
create function private.caller_role(p_workspace_id uuid)
returns public.workspace_role
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role public.workspace_role;
begin
  perform private.require_workspace_role(p_workspace_id, array['owner', 'admin', 'member']::public.workspace_role[]);
  select role into v_role from public.workspace_members
  where workspace_id = p_workspace_id and user_id = (select auth.uid()) and status = 'active';
  return v_role;
end;
$$;

create function private.require_shared(p_workspace_id uuid)
returns public.workspaces
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace public.workspaces%rowtype;
begin
  select * into v_workspace from public.workspaces where id = p_workspace_id for update;
  if not found or v_workspace.type = 'personal' then
    raise exception 'this operation needs a Duo or Group workspace' using errcode = '22023';
  end if;
  return v_workspace;
end;
$$;

create function private.normalize_workspace_name(p_name text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
begin
  if char_length(v_name) not between 1 and 100 then
    raise exception 'name must be 1 to 100 characters' using errcode = '22023';
  end if;
  return v_name;
end;
$$;

-- -----------------------------------------------------------------------------
-- Creation idempotency
-- -----------------------------------------------------------------------------
alter table public.workspaces add column idempotency_key text
  constraint workspaces_idempotency_key_length
  check (idempotency_key is null or char_length(idempotency_key) between 8 and 100);
create unique index workspaces_owner_idempotency_key
  on public.workspaces (owner_id, idempotency_key) where idempotency_key is not null;

-- -----------------------------------------------------------------------------
-- Workspace lifecycle
-- -----------------------------------------------------------------------------
create function public.create_shared_workspace(
  p_type public.workspace_type,
  p_name text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_confirmed_user();
  v_name text := private.normalize_workspace_name(p_name);
  v_workspace_id uuid;
  v_member_id uuid;
begin
  if p_type is null or p_type = 'personal' then
    raise exception 'type must be duo or group' using errcode = '22023';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'idempotency key must be 8 to 100 characters' using errcode = '22023';
  end if;

  select id into v_workspace_id from public.workspaces
  where owner_id = v_actor and idempotency_key = p_idempotency_key;
  if found then
    return v_workspace_id;
  end if;

  insert into public.workspaces (type, name, owner_id, idempotency_key)
  values (p_type, v_name, v_actor, p_idempotency_key)
  returning id into v_workspace_id;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_workspace_id, v_actor, 'owner')
  returning id into v_member_id;

  perform private.write_audit_log(v_workspace_id, v_actor, 'workspace.created', 'workspace', v_workspace_id,
    jsonb_build_object('type', p_type));
  perform private.write_audit_log(v_workspace_id, v_actor, 'membership.created', 'workspace_member', v_member_id,
    jsonb_build_object('role', 'owner'));
  return v_workspace_id;
end;
$$;

create function public.update_workspace(p_workspace_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_name text := private.normalize_workspace_name(p_name);
begin
  update public.workspaces set name = v_name where id = p_workspace_id and name is distinct from v_name;
  if found then
    perform private.write_audit_log(p_workspace_id, v_actor, 'workspace.updated', 'workspace', p_workspace_id,
      jsonb_build_object('fields', jsonb_build_array('name')));
  end if;
end;
$$;

create function public.transfer_ownership(p_workspace_id uuid, p_new_owner_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner']::public.workspace_role[]);
  v_workspace public.workspaces%rowtype := private.require_shared(p_workspace_id);
  v_target public.workspace_members%rowtype;
begin
  if p_new_owner_id is null or p_new_owner_id = v_actor then
    raise exception 'choose another active member as the new owner' using errcode = '22023';
  end if;
  select * into v_target from public.workspace_members
  where workspace_id = p_workspace_id and user_id = p_new_owner_id and status = 'active'
  for update;
  if not found then
    raise exception 'the new owner must be an active member' using errcode = '22023';
  end if;

  -- Order matters for the row triggers; owner consistency is checked at COMMIT.
  update public.workspaces set owner_id = p_new_owner_id where id = p_workspace_id;
  update public.workspace_members set role = 'admin'
  where workspace_id = p_workspace_id and user_id = v_actor and status = 'active';
  update public.workspace_members set role = 'owner' where id = v_target.id;

  perform private.write_audit_log(p_workspace_id, v_actor, 'workspace.ownership_transferred', 'workspace',
    p_workspace_id, jsonb_build_object('new_owner_id', p_new_owner_id, 'previous_role_of_new_owner', v_target.role));
end;
$$;

create function public.close_workspace(p_workspace_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner']::public.workspace_role[]);
  v_workspace public.workspaces%rowtype := private.require_shared(p_workspace_id);
  v_revoked integer;
begin
  -- ADR 0005 Q3: closing with non-zero balances is allowed; the workspace
  -- becomes read-only (require_workspace_role rejects closed workspaces).
  update public.workspaces set status = 'closed', closed_at = now() where id = p_workspace_id;

  update public.invitations
  set revoked_at = now(), revoked_by = v_actor
  where workspace_id = p_workspace_id
    and accepted_at is null and declined_at is null and revoked_at is null;
  get diagnostics v_revoked = row_count;

  perform private.write_audit_log(p_workspace_id, v_actor, 'workspace.closed', 'workspace', p_workspace_id,
    jsonb_build_object('invitations_revoked', v_revoked));
end;
$$;

create function public.leave_workspace(p_workspace_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.workspace_role := private.caller_role(p_workspace_id);
  v_workspace public.workspaces%rowtype := private.require_shared(p_workspace_id);
  v_actor uuid := (select auth.uid());
  v_member_id uuid;
begin
  if v_role = 'owner' then
    raise exception 'transfer ownership to another member before leaving' using errcode = '22023';
  end if;
  update public.workspace_members set status = 'removed', removed_at = now()
  where workspace_id = p_workspace_id and user_id = v_actor and status = 'active'
  returning id into v_member_id;

  perform private.write_audit_log(p_workspace_id, v_actor, 'membership.left', 'workspace_member', v_member_id, '{}'::jsonb);
end;
$$;

-- -----------------------------------------------------------------------------
-- Member management
-- -----------------------------------------------------------------------------
-- Locks and returns the target's active membership after the rank rules:
-- never oneself, and only members of strictly lower rank than the actor.
create function private.manageable_member(p_workspace_id uuid, p_actor_role public.workspace_role, p_user_id uuid)
returns public.workspace_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.workspace_members%rowtype;
begin
  if p_user_id is null or p_user_id = (select auth.uid()) then
    raise exception 'you cannot change your own membership this way' using errcode = '42501';
  end if;
  select * into v_target from public.workspace_members
  where workspace_id = p_workspace_id and user_id = p_user_id and status = 'active'
  for update;
  if not found then
    raise exception 'member not found in this workspace' using errcode = '22023';
  end if;
  if private.role_rank(v_target.role) >= private.role_rank(p_actor_role) then
    raise exception 'you can only manage members with a lower role than yours' using errcode = '42501';
  end if;
  return v_target;
end;
$$;

create function public.change_member_role(p_workspace_id uuid, p_user_id uuid, p_role public.workspace_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_actor_role public.workspace_role := private.caller_role(p_workspace_id);
  v_workspace public.workspaces%rowtype := private.require_shared(p_workspace_id);
  v_target public.workspace_members%rowtype := private.manageable_member(p_workspace_id, v_actor_role, p_user_id);
begin
  -- Assignable roles are strictly below the actor's (owner: admin/member;
  -- admin: member). 'owner' is never assignable.
  if p_role is null or private.role_rank(p_role) >= private.role_rank(v_actor_role) then
    raise exception 'you cannot assign that role' using errcode = '42501';
  end if;
  if v_target.role = p_role then
    return;
  end if;

  update public.workspace_members set role = p_role where id = v_target.id;
  perform private.write_audit_log(p_workspace_id, v_actor, 'membership.role_changed', 'workspace_member', v_target.id,
    jsonb_build_object('from', v_target.role, 'to', p_role));
end;
$$;

create function public.remove_member(p_workspace_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_actor_role public.workspace_role := private.caller_role(p_workspace_id);
  v_workspace public.workspaces%rowtype := private.require_shared(p_workspace_id);
  v_target public.workspace_members%rowtype := private.manageable_member(p_workspace_id, v_actor_role, p_user_id);
begin
  update public.workspace_members set status = 'removed', removed_at = now() where id = v_target.id;
  perform private.write_audit_log(p_workspace_id, v_actor, 'membership.removed', 'workspace_member', v_target.id,
    jsonb_build_object('role', v_target.role));
end;
$$;

-- Co-member names for active members of the workspace (any status, so
-- history keeps its attribution). Never returns email addresses.
create function public.workspace_member_directory(p_workspace_id uuid)
returns table (
  user_id uuid,
  display_name text,
  role public.workspace_role,
  status public.membership_status,
  joined_at timestamptz,
  removed_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, p.display_name, m.role, m.status, m.joined_at, m.removed_at
  from public.workspace_members m
  left join public.profiles p on p.id = m.user_id
  where m.workspace_id = p_workspace_id
    and private.is_active_member(p_workspace_id)
  order by m.status, private.role_rank(m.role) desc, m.joined_at;
$$;

-- -----------------------------------------------------------------------------
-- Invitations
-- -----------------------------------------------------------------------------
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  email text
    constraint invitations_email_normalized
    check (email is null or (email = lower(btrim(email)) and char_length(email) between 3 and 320
                             and email ~ '^[^@[:space:]]+@[^@[:space:]]+$')),
  role public.workspace_role not null
    constraint invitations_role_assignable check (role in ('admin', 'member')),
  token_hash bytea not null
    constraint invitations_token_hash_length check (octet_length(token_hash) = 32),
  expires_at timestamptz not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  accepted_by uuid,
  declined_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  constraint invitations_token_hash_unique unique (token_hash),
  constraint invitations_single_outcome
    check (num_nonnulls(accepted_at, declined_at, revoked_at) <= 1),
  constraint invitations_accepted_by check ((accepted_at is null) = (accepted_by is null)),
  constraint invitations_revoked_by check ((revoked_at is null) = (revoked_by is null)),
  constraint invitations_expiry_after_creation check (expires_at > created_at)
);

comment on table public.invitations is
  'Workspace invitations. Tokens are stored only as sha256 hashes; single-use and expiring.';

create index invitations_workspace_idx on public.invitations (workspace_id, created_at desc);
-- At most one open invitation per email per workspace (expired ones are
-- closed by issue_invitation before a new one is created).
create unique index invitations_one_open_per_email
  on public.invitations (workspace_id, email)
  where email is not null and accepted_at is null and declined_at is null and revoked_at is null;

-- Identity, token and terms are immutable; only one terminal outcome may be
-- recorded, once.
create function private.guard_invitation_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'invitations cannot be deleted; revoke them instead' using errcode = '42501';
  end if;
  if (new.id, new.workspace_id, new.email, new.role, new.token_hash, new.expires_at, new.created_by, new.created_at)
     is distinct from
     (old.id, old.workspace_id, old.email, old.role, old.token_hash, old.expires_at, old.created_by, old.created_at)
     or num_nonnulls(old.accepted_at, old.declined_at, old.revoked_at) > 0 then
    raise exception 'invitations are immutable once created or resolved' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger invitations_guard
  before update or delete on public.invitations
  for each row execute function private.guard_invitation_update();

create function private.invitation_token_hash(p_token text)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select sha256(convert_to(p_token, 'UTF8'));
$$;

-- Creates an invitation after the actor's role checks. Returns the raw token,
-- which is never stored.
create function private.issue_invitation(
  p_workspace_id uuid,
  p_actor uuid,
  p_actor_role public.workspace_role,
  p_email text,
  p_role public.workspace_role,
  out invitation_id uuid,
  out token text,
  out expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace public.workspaces%rowtype := private.require_shared(p_workspace_id);
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_raw bytea;
  v_open integer;
begin
  if v_workspace.status <> 'active' then
    raise exception 'this workspace is closed' using errcode = '22023';
  end if;
  if p_role is null or p_role = 'owner' or private.role_rank(p_role) >= private.role_rank(p_actor_role) then
    raise exception 'you cannot invite someone with that role' using errcode = '42501';
  end if;
  if v_email is not null and (char_length(v_email) > 320 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+$') then
    raise exception 'enter a valid email address' using errcode = '22023';
  end if;

  -- Close expired open invitations so they neither block a new one nor count.
  update public.invitations i
  set revoked_at = now(), revoked_by = p_actor
  where i.workspace_id = p_workspace_id and i.expires_at <= now()
    and i.accepted_at is null and i.declined_at is null and i.revoked_at is null;

  if v_email is not null and exists (
    select 1 from public.invitations i
    where i.workspace_id = p_workspace_id and i.email = v_email
      and i.accepted_at is null and i.declined_at is null and i.revoked_at is null
  ) then
    raise exception 'this email already has a pending invitation; resend it instead' using errcode = '22023';
  end if;

  select count(*) into v_open from public.invitations i
  where i.workspace_id = p_workspace_id
    and i.accepted_at is null and i.declined_at is null and i.revoked_at is null;
  if v_open >= 50 then
    raise exception 'too many pending invitations; revoke some first' using errcode = '22023';
  end if;

  if v_workspace.type = 'duo' and v_open + (
    select count(*) from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.status = 'active'
  ) >= 2 then
    raise exception 'a Duo has room for one partner; revoke the pending invitation or remove a member first'
      using errcode = '22023';
  end if;

  -- 244 random bits from PostgreSQL's cryptographic generator.
  v_raw := decode(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 'hex');
  token := rtrim(translate(encode(v_raw, 'base64'), '+/', '-_'), '=');
  expires_at := now() + interval '7 days';

  insert into public.invitations (workspace_id, email, role, token_hash, expires_at, created_by)
  values (p_workspace_id, v_email, p_role, private.invitation_token_hash(token), expires_at, p_actor)
  returning id into invitation_id;
end;
$$;

create function public.create_invitation(p_workspace_id uuid, p_email text, p_role public.workspace_role)
returns table (invitation_id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_workspace_role(p_workspace_id, array['owner', 'admin']::public.workspace_role[]);
  v_actor_role public.workspace_role := private.caller_role(p_workspace_id);
begin
  select i.invitation_id, i.token, i.expires_at into invitation_id, token, expires_at
  from private.issue_invitation(p_workspace_id, v_actor, v_actor_role, p_email, p_role) i;

  perform private.write_audit_log(p_workspace_id, v_actor, 'invitation.created', 'invitation', invitation_id,
    jsonb_build_object('role', p_role, 'kind', case when nullif(btrim(coalesce(p_email, '')), '') is null then 'link' else 'email' end));
  return next;
end;
$$;

-- Locks an open invitation the actor may manage (admins: member invitations only).
create function private.manageable_invitation(p_invitation_id uuid, out invitation public.invitations, out actor uuid, out actor_role public.workspace_role)
language plpgsql
security definer
set search_path = ''
as $$
begin
  select * into invitation from public.invitations where id = p_invitation_id for update;
  if not found then
    raise exception 'invitation not found' using errcode = '22023';
  end if;
  actor := private.require_workspace_role(invitation.workspace_id, array['owner', 'admin']::public.workspace_role[]);
  actor_role := private.caller_role(invitation.workspace_id);
  if private.role_rank(invitation.role) >= private.role_rank(actor_role) then
    raise exception 'you cannot manage this invitation' using errcode = '42501';
  end if;
  if num_nonnulls(invitation.accepted_at, invitation.declined_at, invitation.revoked_at) > 0 then
    raise exception 'this invitation is no longer open' using errcode = '22023';
  end if;
end;
$$;

create function public.revoke_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v record;
begin
  select * into v from private.manageable_invitation(p_invitation_id);
  update public.invitations set revoked_at = now(), revoked_by = v.actor where id = p_invitation_id;
  perform private.write_audit_log((v.invitation).workspace_id, v.actor, 'invitation.revoked', 'invitation',
    p_invitation_id, '{}'::jsonb);
end;
$$;

-- Replaces an open (or expired) invitation with a fresh token and expiry.
create function public.resend_invitation(p_invitation_id uuid)
returns table (invitation_id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v record;
begin
  select * into v from private.manageable_invitation(p_invitation_id);
  update public.invitations set revoked_at = now(), revoked_by = v.actor where id = p_invitation_id;

  select i.invitation_id, i.token, i.expires_at into invitation_id, token, expires_at
  from private.issue_invitation((v.invitation).workspace_id, v.actor, v.actor_role,
                                (v.invitation).email, (v.invitation).role) i;

  perform private.write_audit_log((v.invitation).workspace_id, v.actor, 'invitation.resent', 'invitation',
    invitation_id, jsonb_build_object('replaces', p_invitation_id));
  return next;
end;
$$;

-- Locks the open, unexpired invitation for a token. One generic error for
-- every failure, so a token's state is not revealed.
create function private.open_invitation(p_token text)
returns public.invitations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation public.invitations%rowtype;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{40,64}$' then
    raise exception 'this invitation is invalid or has expired' using errcode = '22023';
  end if;
  select * into v_invitation from public.invitations
  where token_hash = private.invitation_token_hash(p_token)
  for update;
  if not found
     or num_nonnulls(v_invitation.accepted_at, v_invitation.declined_at, v_invitation.revoked_at) > 0
     or v_invitation.expires_at <= now()
     or not exists (select 1 from public.workspaces w where w.id = v_invitation.workspace_id and w.status = 'active') then
    raise exception 'this invitation is invalid or has expired' using errcode = '22023';
  end if;
  return v_invitation;
end;
$$;

create function private.caller_email()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select lower(btrim(email)) from auth.users where id = (select auth.uid());
$$;

-- What a link shows before acceptance. Returns no rows for any invalid token.
create function public.preview_invitation(p_token text)
returns table (
  workspace_name text,
  workspace_type public.workspace_type,
  role public.workspace_role,
  inviter_name text,
  email_bound boolean,
  email_matches boolean,
  already_member boolean,
  expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_invitation public.invitations%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{40,64}$' then
    return;
  end if;
  select * into v_invitation from public.invitations i
  where i.token_hash = private.invitation_token_hash(p_token)
    and i.accepted_at is null and i.declined_at is null and i.revoked_at is null
    and i.expires_at > now();
  if not found then
    return;
  end if;

  return query
  select w.name, w.type, v_invitation.role, p.display_name,
         v_invitation.email is not null,
         v_invitation.email is null or v_invitation.email = private.caller_email(),
         exists (select 1 from public.workspace_members m
                 where m.workspace_id = w.id and m.user_id = (select auth.uid()) and m.status = 'active'),
         v_invitation.expires_at
  from public.workspaces w
  left join public.profiles p on p.id = v_invitation.created_by
  where w.id = v_invitation.workspace_id and w.status = 'active';
end;
$$;

create function public.accept_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_confirmed_user();
  v_invitation public.invitations%rowtype := private.open_invitation(p_token);
  v_member_id uuid;
begin
  if v_invitation.email is not null and v_invitation.email is distinct from private.caller_email() then
    raise exception 'this invitation was sent to a different email address' using errcode = '42501';
  end if;
  if exists (select 1 from public.workspace_members
             where workspace_id = v_invitation.workspace_id and user_id = v_user and status = 'active') then
    raise exception 'you are already a member of this workspace' using errcode = '22023';
  end if;

  -- The membership trigger enforces the Duo limit and closed workspaces.
  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_invitation.workspace_id, v_user, v_invitation.role)
  returning id into v_member_id;

  update public.invitations set accepted_at = now(), accepted_by = v_user where id = v_invitation.id;

  perform private.write_audit_log(v_invitation.workspace_id, v_user, 'invitation.accepted', 'invitation',
    v_invitation.id, '{}'::jsonb);
  perform private.write_audit_log(v_invitation.workspace_id, v_user, 'membership.created', 'workspace_member',
    v_member_id, jsonb_build_object('role', v_invitation.role, 'invitation_id', v_invitation.id));
  return v_invitation.workspace_id;
end;
$$;

create function public.decline_invitation(p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_invitation public.invitations%rowtype;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  v_invitation := private.open_invitation(p_token);
  if v_invitation.email is not null and v_invitation.email is distinct from private.caller_email() then
    raise exception 'this invitation was sent to a different email address' using errcode = '42501';
  end if;
  update public.invitations set declined_at = now() where id = v_invitation.id;
  perform private.write_audit_log(v_invitation.workspace_id, v_user, 'invitation.declined', 'invitation',
    v_invitation.id, '{}'::jsonb);
end;
$$;

-- -----------------------------------------------------------------------------
-- RLS and grants
-- -----------------------------------------------------------------------------
alter table public.invitations enable row level security;

create policy "Owners and admins read their workspace invitations"
  on public.invitations for select to authenticated
  using ((select private.has_workspace_role(workspace_id, array['owner', 'admin']::public.workspace_role[])));

revoke all on table public.invitations from public, anon, authenticated;
-- No token_hash: even a hash is not needed by any client.
grant select (id, workspace_id, email, role, expires_at, created_by, created_at,
              accepted_at, accepted_by, declined_at, revoked_at, revoked_by)
  on table public.invitations to authenticated;

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_active_member(uuid) to authenticated;
grant execute on function private.has_workspace_role(uuid, public.workspace_role[]) to authenticated;

revoke all on function
  public.create_shared_workspace(public.workspace_type, text, text),
  public.update_workspace(uuid, text),
  public.transfer_ownership(uuid, uuid),
  public.close_workspace(uuid),
  public.leave_workspace(uuid),
  public.change_member_role(uuid, uuid, public.workspace_role),
  public.remove_member(uuid, uuid),
  public.workspace_member_directory(uuid),
  public.create_invitation(uuid, text, public.workspace_role),
  public.revoke_invitation(uuid),
  public.resend_invitation(uuid),
  public.preview_invitation(text),
  public.accept_invitation(text),
  public.decline_invitation(text)
  from public, anon, authenticated;

grant execute on function
  public.create_shared_workspace(public.workspace_type, text, text),
  public.update_workspace(uuid, text),
  public.transfer_ownership(uuid, uuid),
  public.close_workspace(uuid),
  public.leave_workspace(uuid),
  public.change_member_role(uuid, uuid, public.workspace_role),
  public.remove_member(uuid, uuid),
  public.workspace_member_directory(uuid),
  public.create_invitation(uuid, text, public.workspace_role),
  public.revoke_invitation(uuid),
  public.resend_invitation(uuid),
  public.preview_invitation(text),
  public.accept_invitation(text),
  public.decline_invitation(text)
  to authenticated;
