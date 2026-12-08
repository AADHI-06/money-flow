-- =============================================================================
-- Phase 4 (ADR 0005 §7): near-real-time notifications for shared workspaces.
--
--   * Private Supabase Realtime Broadcast channels, topic 'workspace:<uuid>',
--     for Duo and Group workspaces only.
--   * Receiving requires active membership (policy on realtime.messages).
--     There is no INSERT/UPDATE policy, so clients cannot send.
--   * Payloads carry only { entity, op }: no ids, amounts, names or
--     descriptions. Clients treat an event as "refetch", never as data.
--   * A notification failure never rolls back the financial write.
-- =============================================================================

create function private.workspace_topic_allowed(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid;
begin
  if p_topic is null or p_topic !~ '^workspace:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  v_workspace_id := substring(p_topic from 11)::uuid;
  return exists (
    select 1
    from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = v_workspace_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
      and w.type <> 'personal'
  );
end;
$$;

create policy "Active members receive their shared workspace broadcasts"
  on realtime.messages for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and (select private.workspace_topic_allowed((select realtime.topic())))
  );

create function private.notify_workspace_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(coalesce(new, old));
  v_workspace_id uuid;
begin
  if tg_table_name = 'workspaces' then
    v_workspace_id := (v_row ->> 'id')::uuid;
  else
    v_workspace_id := (v_row ->> 'workspace_id')::uuid;
  end if;

  if v_workspace_id is null or not exists (
    select 1 from public.workspaces where id = v_workspace_id and type <> 'personal'
  ) then
    return null;
  end if;

  begin
    perform realtime.send(
      jsonb_build_object('entity', tg_table_name, 'op', lower(tg_op)),
      'change',
      'workspace:' || v_workspace_id::text,
      true
    );
  exception when others then
    -- Realtime is a hint; the authoritative write must still commit.
    raise warning 'realtime notification skipped (%)', sqlstate;
  end;
  return null;
end;
$$;

create trigger workspaces_notify after insert or update on public.workspaces
  for each row execute function private.notify_workspace_change();
create trigger workspace_members_notify after insert or update on public.workspace_members
  for each row execute function private.notify_workspace_change();
create trigger invitations_notify after insert or update on public.invitations
  for each row execute function private.notify_workspace_change();
create trigger accounts_notify after insert or update on public.accounts
  for each row execute function private.notify_workspace_change();
create trigger payment_instruments_notify after insert or update on public.payment_instruments
  for each row execute function private.notify_workspace_change();
create trigger journal_entries_notify after insert or update on public.journal_entries
  for each row execute function private.notify_workspace_change();
create trigger categories_notify after insert or update on public.categories
  for each row execute function private.notify_workspace_change();

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_active_member(uuid) to authenticated;
grant execute on function private.has_workspace_role(uuid, public.workspace_role[]) to authenticated;
grant execute on function private.workspace_topic_allowed(text) to authenticated;
