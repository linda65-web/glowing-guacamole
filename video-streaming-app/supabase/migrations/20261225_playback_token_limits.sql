create table public.playback_token_limits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  window_started_at timestamptz not null,
  request_count integer not null check (request_count > 0)
);

alter table public.playback_token_limits enable row level security;
revoke all on public.playback_token_limits from public, anon, authenticated;

create or replace function public.consume_playback_token_limit(
  p_user_id uuid,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  within_limit boolean;
begin
  if p_user_id is null or p_limit < 1 or p_window_seconds < 1 then
    raise exception 'invalid playback rate-limit parameters'
      using errcode = '22023';
  end if;

  insert into public.playback_token_limits as limits (
    user_id,
    window_started_at,
    request_count
  )
  values (p_user_id, now(), 1)
  on conflict (user_id) do update
  set
    window_started_at = case
      when limits.window_started_at <= now() - make_interval(secs => p_window_seconds)
        then now()
      else limits.window_started_at
    end,
    request_count = case
      when limits.window_started_at <= now() - make_interval(secs => p_window_seconds)
        then 1
      else limits.request_count + 1
    end
  returning request_count <= p_limit into within_limit;

  return within_limit;
end;
$$;

revoke all on function public.consume_playback_token_limit(uuid, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_playback_token_limit(uuid, integer, integer)
  to service_role;
