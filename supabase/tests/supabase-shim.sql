-- Minimal stand-in for the parts of a Supabase Postgres instance that the
-- migrations depend on. Used ONLY by the PGlite security tests; never applied
-- to a real Supabase project (which already provides these objects).
--
-- Mirrors Supabase behaviour that matters for authorization:
--   * API roles anon / authenticated (RLS applies) and service_role (BYPASSRLS)
--   * auth.uid() derived from the request JWT claims
--   * Supabase's broad default privileges on the public schema, so tests prove
--     the migrations explicitly revoke what they must.

create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  email_confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

create function auth.uid() returns uuid
language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

create function auth.role() returns text
language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text
$$;

grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

-- Supabase Realtime (Broadcast authorization). Mirrors the real objects the
-- Phase 4 migration uses: realtime.messages with RLS on and broad grants
-- (policies decide), realtime.topic() and realtime.send().
create schema realtime;
grant usage on schema realtime to anon, authenticated, service_role;

create table realtime.messages (
  id uuid not null default gen_random_uuid(),
  topic text not null,
  extension text not null,
  payload jsonb,
  event text,
  private boolean default false,
  inserted_at timestamp not null default timezone('utc', clock_timestamp())
);
alter table realtime.messages enable row level security;
grant select, insert, update on realtime.messages to anon, authenticated;

create function realtime.topic() returns text
language sql stable
as $$
  select nullif(current_setting('realtime.topic', true), '')::text;
$$;

create function realtime.send(payload jsonb, event text, topic text, private boolean default true)
returns void
language sql
as $$
  -- Like the hosted function: the message id is added to object payloads.
  with m as (select gen_random_uuid() as id)
  insert into realtime.messages (id, payload, event, topic, private, extension)
  select m.id,
         case when jsonb_typeof(payload) <> 'object' or payload ? 'id' then payload
              else jsonb_set(payload, '{id}', to_jsonb(m.id)) end,
         event, topic, private, 'broadcast'
  from m;
$$;
