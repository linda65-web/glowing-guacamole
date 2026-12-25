create type public.video_kind as enum ('film', 'series', 'episode');
create type public.video_status as enum ('draft', 'published', 'archived');
create type public.video_access_tier as enum ('free', 'subscription', 'rental');
create type public.profile_role as enum ('viewer', 'admin');
create type public.subscription_status as enum (
  'incomplete',
  'trialing',
  'active',
  'past_due',
  'canceled',
  'unpaid'
);
create type public.purchase_status as enum ('pending', 'completed', 'refunded');
create type public.purchase_type as enum ('rental');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  avatar_url text,
  role public.profile_role not null default 'viewer',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.videos (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  description text,
  kind public.video_kind not null default 'film',
  status public.video_status not null default 'draft',
  category text not null default 'Short films',
  access_tier public.video_access_tier not null default 'free',
  rental_price_cents integer,
  preview_duration_seconds integer,
  parent_video_id uuid references public.videos (id) on delete cascade,
  season_number integer,
  episode_number integer,
  release_year integer,
  duration_seconds integer,
  poster_url text,
  cloudflare_video_id text unique,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint videos_parent_kind_check check (
    (kind = 'episode' and parent_video_id is not null)
    or (kind in ('film', 'series') and parent_video_id is null)
  ),
  constraint videos_stream_id_check check (
    (kind = 'series' and cloudflare_video_id is null)
    or (kind in ('film', 'episode') and cloudflare_video_id is not null)
  ),
  constraint videos_episode_numbers_check check (
    (kind = 'episode' and season_number > 0 and episode_number > 0)
    or (kind <> 'episode' and season_number is null and episode_number is null)
  ),
  constraint videos_release_year_check check (
    release_year is null or release_year between 1888 and 2200
  ),
  constraint videos_duration_check check (
    duration_seconds is null or duration_seconds > 0
  ),
  constraint videos_preview_duration_check check (
    preview_duration_seconds is null or preview_duration_seconds > 0
  ),
  constraint videos_rental_price_check check (
    (access_tier = 'rental' and rental_price_cents is not null and rental_price_cents >= 0)
    or (access_tier <> 'rental' and rental_price_cents is null)
  )
);

create index videos_catalog_idx
  on public.videos (published_at desc)
  where status = 'published';
create index videos_episodes_idx
  on public.videos (parent_video_id, season_number, episode_number)
  where kind = 'episode' and status = 'published';

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  plan_key text not null,
  status public.subscription_status not null default 'incomplete',
  billing_customer_id text,
  billing_subscription_id text unique,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index subscriptions_user_idx on public.subscriptions (user_id);

create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  video_id uuid not null references public.videos (id) on delete restrict,
  purchase_type public.purchase_type not null default 'rental',
  status public.purchase_status not null default 'pending',
  amount_minor integer not null check (amount_minor >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  billing_payment_id text unique,
  purchased_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

create index purchases_user_idx on public.purchases (user_id);
create index purchases_rental_access_idx
  on public.purchases (user_id, video_id, expires_at)
  where purchase_type = 'rental' and status = 'completed';

create table public.saved_videos (
  user_id uuid not null references public.profiles (id) on delete cascade,
  video_id uuid not null references public.videos (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, video_id)
);

create table public.video_progress (
  user_id uuid not null references public.profiles (id) on delete cascade,
  video_id uuid not null references public.videos (id) on delete cascade,
  position_seconds integer not null default 0 check (position_seconds >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, video_id)
);

create table public.video_views (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.videos (id) on delete cascade,
  viewer_id uuid not null references auth.users (id) on delete cascade,
  viewed_on date not null default current_date,
  viewed_at timestamptz not null default now(),
  unique (video_id, viewer_id, viewed_on)
);

create index video_views_video_idx on public.video_views (video_id, viewed_at desc);

create table public.playback_token_limits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  window_started_at timestamptz not null,
  request_count integer not null check (request_count > 0)
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role = 'admin'
  );
$$;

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

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    new.raw_user_meta_data ->> 'display_name',
    new.raw_user_meta_data ->> 'avatar_url'
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.create_profile_for_new_user();

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.admin_dashboard_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  stats jsonb;
begin
  if not public.is_admin() then
    raise exception 'admin access required' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'active_subscribers',
    (
      select count(distinct user_id)
      from public.subscriptions
      where status in ('active', 'trialing')
        and current_period_end > now()
    ),
    'rentals_last_30_days',
    (
      select count(*)
      from public.purchases
      where purchase_type = 'rental'
        and status = 'completed'
        and purchased_at >= now() - interval '30 days'
    ),
    'top_videos',
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'video_id', ranked.video_id,
            'title', ranked.title,
            'views', ranked.views
          )
          order by ranked.views desc
        )
        from (
          select v.id as video_id, v.title, count(views.id) as views
          from public.video_views as views
          join public.videos as v on v.id = views.video_id
          group by v.id, v.title
          order by count(views.id) desc, v.title
          limit 5
        ) as ranked
      ),
      '[]'::jsonb
    )
  )
  into stats;

  return stats;
end;
$$;

revoke all on function public.admin_dashboard_stats() from public, anon;
grant execute on function public.admin_dashboard_stats() to authenticated;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create trigger videos_set_updated_at
  before update on public.videos
  for each row execute function public.set_updated_at();

create trigger subscriptions_set_updated_at
  before update on public.subscriptions
  for each row execute function public.set_updated_at();

create trigger video_progress_set_updated_at
  before update on public.video_progress
  for each row execute function public.set_updated_at();

alter table public.profiles enable row level security;
alter table public.videos enable row level security;
alter table public.subscriptions enable row level security;
alter table public.purchases enable row level security;
alter table public.saved_videos enable row level security;
alter table public.video_progress enable row level security;
alter table public.video_views enable row level security;

revoke all on public.video_views from public, anon, authenticated;
grant select on public.video_views to authenticated;

revoke select on public.videos from public, anon, authenticated;
revoke select (cloudflare_video_id)
  on public.videos from public, anon, authenticated;
grant select (
  id,
  slug,
  title,
  description,
  kind,
  status,
  category,
  access_tier,
  rental_price_cents,
  preview_duration_seconds,
  parent_video_id,
  season_number,
  episode_number,
  release_year,
  duration_seconds,
  poster_url,
  published_at,
  created_at,
  updated_at
) on public.videos to anon, authenticated;

create policy "Profiles are readable by their owner and admins"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id or (select public.is_admin()));

create policy "Published videos are readable"
  on public.videos for select to anon, authenticated
  using (status = 'published' or (select public.is_admin()));

create policy "Admins can manage videos"
  on public.videos for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Admins can read video view stats"
  on public.video_views for select to authenticated
  using ((select public.is_admin()));

create policy "Users can read their subscriptions"
  on public.subscriptions for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "Users can read their purchases"
  on public.purchases for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "Users can manage their saved videos"
  on public.saved_videos for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "Users can read their own video progress"
  on public.video_progress for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Users can write their own video progress"
  on public.video_progress for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "Users can update their own video progress"
  on public.video_progress for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
