-- =============================================================================
-- Phase 1: server-side rate limiting for authentication endpoints.
--
-- Supabase Auth applies per-IP limits, but sign-in calls made from the Next.js
-- server all share the server's IP, so the app enforces its own limits keyed
-- by the *client* IP and target email. Keys are SHA-256 hashes computed by the
-- server; raw IPs and emails are never stored.
--
-- Only the service role may call consume_rate_limit (from trusted server code).
-- =============================================================================

create table private.rate_limit_buckets (
  key text primary key
    constraint rate_limit_buckets_key_length check (char_length(key) between 1 and 200),
  window_started_at timestamptz not null,
  hits integer not null constraint rate_limit_buckets_hits_non_negative check (hits >= 0)
);

comment on table private.rate_limit_buckets is
  'Fixed-window counters for auth rate limiting. Keys are hashed; no raw identifiers.';

alter table private.rate_limit_buckets enable row level security;
revoke all on table private.rate_limit_buckets from public, anon, authenticated;

-- Records one hit for p_key and returns true while the caller is within
-- p_limit hits per p_window_seconds (fixed window).
create function public.consume_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_window interval;
  v_hits integer;
begin
  if p_key is null or char_length(p_key) = 0 or p_limit is null or p_limit < 1
     or p_window_seconds is null or p_window_seconds < 1 then
    raise exception 'invalid rate limit arguments' using errcode = '22023';
  end if;
  v_window := make_interval(secs => p_window_seconds);

  insert into private.rate_limit_buckets as b (key, window_started_at, hits)
  values (p_key, v_now, 1)
  on conflict (key) do update
    set hits = case when b.window_started_at <= v_now - v_window then 1 else b.hits + 1 end,
        window_started_at = case when b.window_started_at <= v_now - v_window then v_now else b.window_started_at end
  returning hits into v_hits;

  -- Opportunistic cleanup of stale buckets.
  if random() < 0.01 then
    delete from private.rate_limit_buckets where window_started_at < v_now - interval '1 day';
  end if;

  return v_hits <= p_limit;
end;
$$;

comment on function public.consume_rate_limit(text, integer, integer) is
  'Service-role only. Records a hit and returns whether the key is within its limit.';

revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;
