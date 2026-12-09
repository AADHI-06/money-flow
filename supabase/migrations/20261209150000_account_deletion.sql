-- =============================================================================
-- Phase 10 (ADR 0010 §7): account deletion.
--
--   public.delete_my_account(p_confirm_email) runs as the signed-in user and,
--   in one transaction:
--     1. checks the typed email matches the account;
--     2. refuses while the user owns an active shared space that has other
--        active members (transfer ownership or close it first);
--     3. closes active shared spaces the user owns alone (records kept);
--     4. leaves every other shared space (membership 'removed'; records kept,
--        shown as "Former member");
--     5. deletes the user's Personal workspace and everything in it;
--     6. writes one 'account.deleted' audit record (no workspace, no PII).
--   The server then deletes the auth user through the service role, which
--   cascades to public.profiles.
--
--   Posted history is otherwise immutable. The ONLY way to remove it is
--   private.purge_personal_workspace, which marks the workspace in
--   private.workspace_purges for the current transaction; the append-only
--   guard triggers skip rows of a marked workspace. Shared workspaces can
--   never be marked.
--
--   Shared records keep the deleted user's id as plain attribution, like
--   actor_id in audit_logs. The foreign keys from workspaces.owner_id and
--   workspace_members.user_id to auth.users are dropped for this, since
--   they would otherwise block deleting the auth user.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Attribution survives the auth user.
-- -----------------------------------------------------------------------------
alter table public.workspaces drop constraint workspaces_owner_id_fkey;
alter table public.workspace_members drop constraint workspace_members_user_id_fkey;

comment on column public.workspaces.owner_id is
  'Owner user id. No FK: a closed shared space keeps its deleted owner''s id as attribution (ADR 0010 §7).';
comment on column public.workspace_members.user_id is
  'Member user id. No FK: memberships of deleted users remain as attribution (ADR 0010 §7).';

-- -----------------------------------------------------------------------------
-- Purge marker: valid only inside the transaction that wrote it.
-- -----------------------------------------------------------------------------
create table private.workspace_purges (
  workspace_id uuid primary key,
  txid bigint not null default txid_current()
);
alter table private.workspace_purges enable row level security;
revoke all on table private.workspace_purges from public, anon, authenticated;

comment on table private.workspace_purges is
  'Personal workspaces being deleted in the current transaction. Written only by private.purge_personal_workspace.';

create function private.purge_allowed(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.workspace_purges
    where workspace_id = p_workspace_id and txid = txid_current()
  );
$$;

-- The append-only guards stand aside only for a workspace being purged.
drop trigger audit_logs_immutable on public.audit_logs;
create trigger audit_logs_immutable
  before update or delete on public.audit_logs
  for each row when (old.workspace_id is null or not private.purge_allowed(old.workspace_id))
  execute function private.prevent_audit_log_mutation();

drop trigger ledger_entries_immutable on public.ledger_entries;
create trigger ledger_entries_immutable
  before update or delete on public.ledger_entries
  for each row when (not private.purge_allowed(old.workspace_id))
  execute function private.prevent_ledger_mutation();

drop trigger journal_entries_guard on public.journal_entries;
create trigger journal_entries_guard
  before update or delete on public.journal_entries
  for each row when (not private.purge_allowed(old.workspace_id))
  execute function private.guard_journal_update();

drop trigger invitations_guard on public.invitations;
create trigger invitations_guard
  before update or delete on public.invitations
  for each row when (not private.purge_allowed(old.workspace_id))
  execute function private.guard_invitation_update();

drop trigger expense_splits_guard on public.expense_splits;
create trigger expense_splits_guard
  before update or delete on public.expense_splits
  for each row when (not private.purge_allowed(old.workspace_id))
  execute function private.guard_expense_split();

drop trigger split_participants_immutable on public.split_participants;
create trigger split_participants_immutable
  before update or delete on public.split_participants
  for each row when (not private.purge_allowed(old.workspace_id))
  execute function private.prevent_split_participant_mutation();

drop trigger settlements_guard on public.settlements;
create trigger settlements_guard
  before update or delete on public.settlements
  for each row when (not private.purge_allowed(old.workspace_id))
  execute function private.guard_settlement();

drop trigger savings_contributions_immutable on public.savings_contributions;
create trigger savings_contributions_immutable
  before update or delete on public.savings_contributions
  for each row when (not private.purge_allowed(old.workspace_id))
  execute function private.prevent_savings_contribution_mutation();

drop trigger investment_transactions_append_only on public.investment_transactions;
create trigger investment_transactions_append_only
  before update or delete on public.investment_transactions
  for each row when (not private.purge_allowed(old.workspace_id))
  execute function private.prevent_investment_history_mutation();

drop trigger investment_valuations_append_only on public.investment_valuations;
create trigger investment_valuations_append_only
  before update or delete on public.investment_valuations
  for each row when (not private.purge_allowed(old.workspace_id))
  execute function private.prevent_investment_history_mutation();

-- -----------------------------------------------------------------------------
-- Deletes a Personal workspace and everything in it. Children first; each
-- statement removes a whole table's rows for the workspace, so references
-- within a table (reversals, refunds, parent categories) resolve together.
-- Nothing outside a Personal workspace references its rows: links from a
-- Personal journal to a shared one point outward only.
-- -----------------------------------------------------------------------------
create function private.purge_personal_workspace(p_workspace_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type public.workspace_type;
  v_journals integer;
begin
  select type into v_type from public.workspaces where id = p_workspace_id for update;
  if not found then
    return jsonb_build_object('journals_deleted', 0);
  end if;
  if v_type <> 'personal' then
    raise exception 'only a Personal workspace can be purged' using errcode = '42501';
  end if;

  insert into private.workspace_purges (workspace_id) values (p_workspace_id)
  on conflict (workspace_id) do update set txid = txid_current();

  delete from public.import_rows where workspace_id = p_workspace_id;
  delete from public.import_batches where workspace_id = p_workspace_id;
  delete from public.account_import_mappings where workspace_id = p_workspace_id;
  delete from public.investment_valuations where workspace_id = p_workspace_id;
  delete from public.investment_transactions where workspace_id = p_workspace_id;
  delete from public.savings_contributions where workspace_id = p_workspace_id;
  delete from public.budget_categories where workspace_id = p_workspace_id;
  delete from public.budgets where workspace_id = p_workspace_id;
  delete from public.split_participants where workspace_id = p_workspace_id;
  delete from public.expense_splits where workspace_id = p_workspace_id;
  delete from public.settlements where workspace_id = p_workspace_id;
  delete from public.ledger_entries where workspace_id = p_workspace_id;
  delete from public.journal_entries where workspace_id = p_workspace_id;
  get diagnostics v_journals = row_count;
  delete from public.investment_holdings where workspace_id = p_workspace_id;
  delete from public.savings_goals where workspace_id = p_workspace_id;
  delete from public.payment_instruments where workspace_id = p_workspace_id;
  delete from public.accounts where workspace_id = p_workspace_id;
  delete from public.categories where workspace_id = p_workspace_id;
  delete from public.invitations where workspace_id = p_workspace_id;
  delete from public.audit_logs where workspace_id = p_workspace_id;
  delete from public.workspace_members where workspace_id = p_workspace_id;
  delete from public.workspaces where id = p_workspace_id;

  delete from private.workspace_purges where workspace_id = p_workspace_id;
  return jsonb_build_object('journals_deleted', v_journals);
end;
$$;

-- -----------------------------------------------------------------------------
-- The user-facing entry point. Idempotent: a retry after the Personal
-- workspace is gone (for example if deleting the auth user failed) succeeds.
-- -----------------------------------------------------------------------------
create function public.delete_my_account(p_confirm_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_email text;
  v_blocking integer;
  v_closed integer := 0;
  v_left integer := 0;
  v_ws record;
  v_personal uuid;
  v_purge jsonb := jsonb_build_object('journals_deleted', 0);
begin
  if v_user is null then
    raise exception 'sign in to delete your account' using errcode = '42501';
  end if;

  select email into v_email from auth.users where id = v_user;
  if v_email is null
     or lower(btrim(coalesce(p_confirm_email, ''))) <> lower(btrim(v_email)) then
    raise exception 'the email does not match this account' using errcode = '22023';
  end if;

  -- Serialise with membership changes on every space the user is in.
  perform 1 from public.workspace_members
  where user_id = v_user and status = 'active'
  for update;

  select count(*) into v_blocking
  from public.workspaces w
  join public.workspace_members m on m.workspace_id = w.id
  where w.type <> 'personal' and w.status = 'active'
    and m.user_id = v_user and m.status = 'active' and m.role = 'owner'
    and exists (
      select 1 from public.workspace_members o
      where o.workspace_id = w.id and o.status = 'active' and o.user_id <> v_user
    );
  if v_blocking > 0 then
    raise exception 'transfer ownership of, or close, the shared spaces you own before deleting your account'
      using errcode = '22023';
  end if;

  -- Shared spaces owned alone: close them; their records stay.
  for v_ws in
    select w.id from public.workspaces w
    join public.workspace_members m on m.workspace_id = w.id
    where w.type <> 'personal' and w.status = 'active'
      and m.user_id = v_user and m.status = 'active' and m.role = 'owner'
  loop
    update public.workspaces set status = 'closed', closed_at = now() where id = v_ws.id;
    update public.invitations set revoked_at = now(), revoked_by = v_user
    where workspace_id = v_ws.id and accepted_at is null and declined_at is null and revoked_at is null;
    perform private.write_audit_log(v_ws.id, v_user, 'workspace.closed', 'workspace', v_ws.id,
      jsonb_build_object('reason', 'account_deleted'));
    v_closed := v_closed + 1;
  end loop;

  -- Every other shared membership: leave. Owner memberships of closed
  -- spaces stay as attribution (each workspace keeps exactly one owner).
  for v_ws in
    update public.workspace_members m
    set status = 'removed', removed_at = now()
    from public.workspaces w
    where w.id = m.workspace_id and w.type <> 'personal'
      and m.user_id = v_user and m.status = 'active' and m.role <> 'owner'
    returning m.workspace_id, m.id
  loop
    perform private.write_audit_log(v_ws.workspace_id, v_user, 'membership.left', 'workspace_member', v_ws.id,
      jsonb_build_object('reason', 'account_deleted'));
    v_left := v_left + 1;
  end loop;

  select id into v_personal from public.workspaces where owner_id = v_user and type = 'personal';
  if v_personal is not null then
    v_purge := private.purge_personal_workspace(v_personal);
  end if;

  perform private.write_audit_log(null, v_user, 'account.deleted', 'user', v_user,
    jsonb_build_object('spaces_left', v_left, 'spaces_closed', v_closed,
                       'personal_journals_deleted', v_purge -> 'journals_deleted'));

  return jsonb_build_object('spaces_left', v_left, 'spaces_closed', v_closed);
end;
$$;

comment on function public.delete_my_account(text) is
  'ADR 0010 §7: leaves shared spaces and deletes the caller''s Personal workspace. The server deletes the auth user afterwards.';

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
-- Trigger WHEN conditions run as the caller, so every role that writes these
-- tables needs it. It only answers whether the current transaction is
-- purging that workspace; marking one stays limited to the purge function.
revoke all on function private.purge_allowed(uuid) from public, anon;
grant execute on function private.purge_allowed(uuid) to authenticated, service_role;
revoke all on function private.purge_personal_workspace(uuid) from public, anon, authenticated;
revoke all on function public.delete_my_account(text) from public, anon, authenticated;
grant execute on function public.delete_my_account(text) to authenticated;
