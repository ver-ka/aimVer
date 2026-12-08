-- aimver accounts: badges, trophies a player earns and keeps.
--
-- public.badges holds one row per player and badge with the time it was earned (`at`), and `backfill`,
-- set on the rows the launch backfill at the end of this file granted (their time is the launch, not
-- when they were earned). The ids are BADGES of src/account/badges.ts in its rarity order, rarest first
-- (a test holds badges_badge_check, profiles_badge_check and public.badge_list() equal to it). The
-- rules are src/account/badgeRules.ts; the shared cases (src/account/badgeCases.ts) and the fixtures
-- hold the SQL here equal to them (supabase/tests/badges.test.ts):
-- - effort: time-1h/10h/50h/100h (played_ms summed), runs-100/1000/10000 (a count) and streak-7/30
--   (consecutive UTC days, gaps and islands) read the player's verified runs that are not hidden, held
--   included, on a board or not. A higher tier comes with the lower ones;
-- - all-rounder (a counted run on each of the 5 drills) and perfect (a counted 60 s gridshot or
--   precision run at accuracy 1) read counted runs: verified, not held, not hidden, on a board;
-- - beta: a profile made before 2027-01-01 00:00 UTC;
-- - first and top10: rank 1, and 1 to 10, on an all-time board (board_window, the board rule);
-- - podium: top 3 on a board over a UTC month from 2026-12 that has ended (season_podiums_at's months);
-- - dev: two fixed accounts by user id, the owner (handle nexus) and ayk, read from the live database
--   on 2026-12-09; never by handle, which anyone may claim. Supporter: nothing yet.
--
-- Kept forever: no rule takes a badge back, and nothing deletes a row but the account's cascade and
-- moderation. Only hiding a run revokes through it: a run set back to held or unverified by hand, or
-- deleted outright, keeps what it earned (no code path does either today). The run-bound badges (RUN_BOUND: first, top10, podium, perfect) record in
-- public.badge_runs every run that earned them. When a run becomes hidden its badge_runs go, and a
-- run-bound badge with no run left goes with them; a ban removes the player's run-bound badges
-- outright. Effort badges, beta and dev stay. Unhidden or unbanned, a player gets back, from the next
-- award_ranks and sweep, what they still hold.
--
-- The server awards (service role): award_badges on a ranked submit (with the submit's run and rank),
-- award_ranks and then award_sweep in the daily cron and in the backfill. A banned player, or a user
-- without a profile, gets nothing. Every grant is `on conflict do nothing`, so any of them may run
-- again.
--
-- Locks: a grant takes a share lock on the player's profile and checks it under the lock, so a ban that
-- commits meanwhile is never undone. It takes the run it records `for share skip locked`: a run being
-- written (a hide in flight) is passed over, never waited on, and that grant is lost. award_badges
-- then answers null and the submit tries it once more, in a new transaction (a hide queued on the
-- profile goes first, so the retry sees the run hidden); otherwise the next award_ranks or sweep
-- grants it only if the run still earns it then: first and top10 only while the player still holds
-- the rank, podium and perfect while the run still counts. The revoke triggers take the profile `for update` before they delete, so they wait for
-- any award on that player to commit and then see its badge_runs: a hide never deletes a badge that a
-- racing award holds through another run, and since an award waits on profiles only, the two cannot
-- deadlock.
--
-- profiles.badge is the player's pick (null: auto, the rarest). A client may store any of the 17; the
-- reads show it only while it is earned. Clients read their own badges and badge_runs and never write
-- them.
--
-- The public reads: profile_page lists the player's badges (badges_of), and each row of board_page and
-- board_rank carries one (badge_shown: the pick while it is earned, else the rarest, else null). A
-- banned player has no page and no rows, as before.
--
-- An app deployed before this migration keeps working on it: it never selects profiles.badge, the new
-- tables and functions are new names, profile_page only gains the key badges, and board_page and
-- board_rank keep their arguments and their 12 columns in order before the new badge column (the app
-- reads them by name). The backfill comes after every DDL statement and takes as long as the awards
-- take (supabase/tests/badges.test.ts times it over 20000 players); the locks the DDL took on profiles
-- and runs are held through it, so push at a quiet hour. A lock it cannot get in
-- 5 s fails the migration (lock_timeout) rather than queue the site's reads behind it; rerun it then.

set lock_timeout = '5s';

-- Tables ----------------------------------------------------------------------------------------------

create table public.badges (
  user_id uuid not null references public.profiles (id) on delete cascade,
  badge text not null constraint badges_badge_check check (badge in (
    'dev', 'supporter', 'first', 'perfect', 'podium', 'time-100h', 'runs-10000', 'streak-30', 'top10',
    'time-50h', 'runs-1000', 'all-rounder', 'streak-7', 'time-10h', 'beta', 'runs-100', 'time-1h')),
  at timestamptz not null default now(),
  backfill boolean not null default false,
  primary key (user_id, badge)
);

create table public.badge_runs (
  user_id uuid not null,
  badge text not null check (badge in ('first', 'top10', 'podium', 'perfect')),
  run_id uuid not null,
  drill text not null,
  duration_ms integer not null,
  primary key (user_id, badge, run_id),
  foreign key (user_id, badge) references public.badges (user_id, badge) on delete cascade,
  foreign key (user_id, run_id) references public.runs (user_id, id) on delete cascade
);
-- A hidden run's rows, and a deleted run's cascade, are found by the run.
create index badge_runs_run on public.badge_runs (user_id, run_id);

alter table public.profiles
  add column badge text,
  add constraint profiles_badge_check check (badge is null or badge in (
    'dev', 'supporter', 'first', 'perfect', 'podium', 'time-100h', 'runs-10000', 'streak-30', 'top10',
    'time-50h', 'runs-1000', 'all-rounder', 'streak-7', 'time-10h', 'beta', 'runs-100', 'time-1h'));

-- The client's update grant gains badge, nothing else.
grant update (badge) on public.profiles to authenticated;

-- Clients read their own rows and write none; the service role keeps its default rights.
alter table public.badges enable row level security;
alter table public.badge_runs enable row level security;
revoke all on public.badges, public.badge_runs from anon, authenticated;
grant select on public.badges, public.badge_runs to authenticated;
create policy badges_select on public.badges for select to authenticated
  using (user_id = (select auth.uid()));
create policy badge_runs_select on public.badge_runs for select to authenticated
  using (user_id = (select auth.uid()));

-- Internal functions ----------------------------------------------------------------------------------

-- The 17 badges in the order of BADGES (rarity, rarest first).
create function public.badge_list() returns table (id text, ord integer)
  language sql immutable security definer set search_path = ''
  as $$
  select * from (values
    ('dev', 1), ('supporter', 2), ('first', 3), ('perfect', 4), ('podium', 5), ('time-100h', 6),
    ('runs-10000', 7), ('streak-30', 8), ('top10', 9), ('time-50h', 10), ('runs-1000', 11),
    ('all-rounder', 12), ('streak-7', 13), ('time-10h', 14), ('beta', 15), ('runs-100', 16), ('time-1h', 17)
  ) as b (id, ord)
$$;

-- badgesDue of src/account/badgeRules.ts: the badges a player's account and runs earn, with the runs
-- that earn perfect (one row each); a badge without a run has nulls there. Rank badges, dev and
-- supporter are not decided here. It reads the player's runs once, through the runs primary key.
create function public.badges_due(p_user uuid)
  returns table (badge text, run_id uuid, drill text, duration_ms integer)
  language sql stable security definer set search_path = ''
  as $$
  with effort as materialized (
    select r.id, r.at, r.drill, r.duration_ms, r.played_ms, r.accuracy, r.held
    from public.runs r
    where r.user_id = p_user and r.verified and not r.hidden
  ),
  totals as (
    select coalesce(sum(e.played_ms), 0) as played, count(*) as runs from effort e
  ),
  -- Gaps and islands: consecutive days share day - row_number().
  streak as (
    select coalesce(max(s.n), 0) as best
    from (
      select count(*) as n
      from (select d.day - (row_number() over (order by d.day))::integer as island
            from (select distinct (e.at at time zone 'utc')::date as day from effort e) d) i
      group by i.island
    ) s
  ),
  -- The boards by a join: on_board per run is a definer call per row, never inlined.
  counted as materialized (
    select e.id, e.drill, e.duration_ms, e.accuracy
    from effort e join public.boards() b on b.drill = e.drill and b.duration_ms = e.duration_ms
    where not e.held
  ),
  due as (
    select t.badge, null::uuid as run_id, null::text as drill, null::integer as duration_ms
    from totals, (values ('time-1h', 3600000), ('time-10h', 36000000), ('time-50h', 180000000), ('time-100h', 360000000)) t (badge, ms)
    where totals.played >= t.ms
    union all
    select t.badge, null, null, null
    from totals, (values ('runs-100', 100), ('runs-1000', 1000), ('runs-10000', 10000)) t (badge, n)
    where totals.runs >= t.n
    union all
    select t.badge, null, null, null
    from streak, (values ('streak-7', 7), ('streak-30', 30)) t (badge, n)
    where streak.best >= t.n
    union all
    select 'all-rounder', null, null, null
    where not exists (
      select 1 from (select distinct b.drill from public.boards() b) d
      where not exists (select 1 from counted c where c.drill = d.drill))
    union all
    select 'perfect', c.id, c.drill, c.duration_ms
    from counted c
    where c.accuracy >= 1 and c.duration_ms = 60000 and c.drill in ('gridshot', 'precision')
    union all
    select 'beta', null, null, null
    from public.profiles p
    where p.id = p_user and p.created_at < timestamptz '2027-01-01 00:00:00+00'
  )
  select due.* from due join public.badge_list() l on l.id = due.badge order by l.ord, due.run_id
$$;

-- Grants a badge, and records its run when p_run is set; true when the badge is new. Nothing (false)
-- for a player who is not shown (checked under a share lock on the profile, which waits for a ban in
-- flight), or for a run that is not live (verified, not held, not hidden); null for a live run locked
-- by a write in flight (skip locked: an award never waits on a run, and a skipped grant is not retried
-- here; the header explains the order and when it comes back).
create function public.badge_grant(p_user uuid, p_badge text, p_run uuid, p_drill text, p_duration_ms integer)
  returns boolean
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  fresh boolean;
begin
  perform 1 from public.profiles p where p.id = p_user and not p.banned for share;
  if not found then
    return false;
  end if;
  if p_run is not null then
    perform 1 from public.runs r
    where r.user_id = p_user and r.id = p_run and r.verified and not r.held and not r.hidden
    for share skip locked;
    if not found then
      -- Passed over for a lock (null), or not live (false): the read without a lock tells which.
      perform 1 from public.runs r
      where r.user_id = p_user and r.id = p_run and r.verified and not r.held and not r.hidden;
      return case when found then null else false end;
    end if;
  end if;
  insert into public.badges (user_id, badge) values (p_user, p_badge) on conflict do nothing;
  fresh := found;
  if p_run is not null then
    insert into public.badge_runs (user_id, badge, run_id, drill, duration_ms)
    values (p_user, p_badge, p_run, p_drill, p_duration_ms)
    on conflict do nothing;
  end if;
  return fresh;
end $$;

revoke execute on function public.badge_list(), public.badges_due(uuid), public.badge_grant(uuid, text, uuid, text, integer)
  from public, anon, authenticated, service_role;

-- The server's awards ---------------------------------------------------------------------------------

-- On a submit, and for each player of the sweep: every badge due, plus, when p_run is a counted run of
-- the player ranked p_rank 1..10 on its all-time board (the rank the submit read), top10, and first at
-- 1, for that run. The number of new badges; 0 for a player who is not shown; null when a rank grant
-- passed over its run, locked by a write in flight (the submit tries once more).
create function public.award_badges(p_user uuid, p_run uuid, p_rank integer) returns integer
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  added integer := 0;
  passed boolean := false;
  g boolean;
  d record;
  r record;
begin
  if not public.shown(p_user) then
    return 0;
  end if;
  for d in select * from public.badges_due(p_user) loop
    if public.badge_grant(p_user, d.badge, d.run_id, d.drill, d.duration_ms) then
      added := added + 1;
    end if;
  end loop;
  if p_run is not null and p_rank between 1 and 10 then
    select x.id, x.drill, x.duration_ms into r
    from public.runs x
    where x.user_id = p_user and x.id = p_run and x.verified and not x.held and not x.hidden
      and public.on_board(x.drill, x.duration_ms);
    if found then
      if p_rank = 1 then
        g := public.badge_grant(p_user, 'first', r.id, r.drill, r.duration_ms);
        passed := passed or g is null;
        added := added + case when g then 1 else 0 end;
      end if;
      g := public.badge_grant(p_user, 'top10', r.id, r.drill, r.duration_ms);
      passed := passed or g is null;
      added := added + case when g then 1 else 0 end;
    end if;
  end if;
  return case when passed then null else added end;
end $$;

-- In the cron and the backfill: top10 (and first at 1) for each all-time board's top 10, and podium
-- for each board's top 3 of every season finished by p_now (the months of season_podiums_at, read
-- from board_window for the run). The number of new badges.
create function public.award_ranks(p_now timestamptz) returns integer
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  added integer := 0;
  x record;
begin
  for x in
    select w.user_id, w.run_id, w.rank, b.drill, b.duration_ms
    from public.boards() b
    cross join lateral public.board_window(b.drill, b.duration_ms, null, null) w
    where w.rank <= 10
    order by b.ord, w.rank
  loop
    if x.rank = 1 and public.badge_grant(x.user_id, 'first', x.run_id, x.drill, x.duration_ms) then
      added := added + 1;
    end if;
    if public.badge_grant(x.user_id, 'top10', x.run_id, x.drill, x.duration_ms) then
      added := added + 1;
    end if;
  end loop;
  for x in
    select w.user_id, w.run_id, b.drill, b.duration_ms
    from (
      select s as start
      from generate_series(timestamp '2026-12-01 00:00:00', p_now at time zone 'utc', interval '1 month') s
      where s + interval '1 month' <= p_now at time zone 'utc'
    ) m
    cross join public.boards() b
    cross join lateral public.board_window(b.drill, b.duration_ms, m.start at time zone 'utc',
      (m.start + interval '1 month') at time zone 'utc') w
    where w.rank <= 3
    order by m.start, b.ord, w.rank
  loop
    if public.badge_grant(x.user_id, 'podium', x.run_id, x.drill, x.duration_ms) then
      added := added + 1;
    end if;
  end loop;
  return added;
end $$;

-- award_badges(id, null, null) for the next p_limit shown players by id after p_after (from the
-- first when null). The last id done, or null when none was left.
create function public.award_sweep(p_after uuid, p_limit integer) returns uuid
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  last_id uuid;
  u uuid;
begin
  for u in
    select p.id from public.profiles p
    where public.shown(p.id) and (p_after is null or p.id > p_after)
    order by p.id
    limit p_limit
  loop
    perform public.award_badges(u, null, null);
    last_id := u;
  end loop;
  return last_id;
end $$;

revoke execute on function public.award_badges(uuid, uuid, integer), public.award_ranks(timestamptz),
  public.award_sweep(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.award_badges(uuid, uuid, integer), public.award_ranks(timestamptz),
  public.award_sweep(uuid, integer)
  to service_role;

-- Revokes ---------------------------------------------------------------------------------------------

-- A run that becomes hidden no longer holds a badge: its badge_runs go, then each run-bound badge of
-- the player that has no run left. Definer rights, so a hide by any role that may set it revokes. The
-- profile first, `for update`: an award on the player commits before the deletes look.
create function private.badges_run_hidden() returns trigger
  language plpgsql security definer set search_path = ''
  as $$
begin
  perform 1 from public.profiles p where p.id = new.user_id for update;
  delete from public.badge_runs br where br.user_id = new.user_id and br.run_id = new.id;
  delete from public.badges b
  where b.user_id = new.user_id and b.badge in ('first', 'top10', 'podium', 'perfect')
    and not exists (select 1 from public.badge_runs br where br.user_id = b.user_id and br.badge = b.badge);
  return null;
end $$;
create trigger runs_badges_hidden after update of hidden on public.runs
  for each row when (new.hidden and not old.hidden) execute function private.badges_run_hidden();

-- A banned player loses every run-bound badge (their badge_runs cascade) and keeps the rest. The
-- profile `for update` first, as above.
create function private.badges_banned() returns trigger
  language plpgsql security definer set search_path = ''
  as $$
begin
  perform 1 from public.profiles p where p.id = new.id for update;
  delete from public.badges b where b.user_id = new.id and b.badge in ('first', 'top10', 'podium', 'perfect');
  return null;
end $$;
create trigger profiles_badges_banned after update of banned on public.profiles
  for each row when (new.banned and not old.banned) execute function private.badges_banned();

revoke execute on function private.badges_run_hidden(), private.badges_banned() from public, anon, authenticated;

-- Reads ------------------------------------------------------------------------------------------------

-- shownBadge of src/account/badges.ts: the badge a player's rows show. Their pick while they hold it,
-- else the rarest they hold, else null. An unearned or revoked pick never shows.
create function public.badge_shown(p_user uuid, p_choice text) returns text
  language sql stable security definer set search_path = ''
  as $$
  select b.badge
  from public.badges b join public.badge_list() l on l.id = b.badge
  where b.user_id = p_user
  order by b.badge is not distinct from p_choice desc, l.ord
  limit 1
$$;

-- A player's badges for the profile, rarest first: [{ id, at, backfill, boards: [{ drill, duration_ms }] }],
-- the boards each run-bound badge was earned on, once each, in board order ([] for the rest); [] for none.
create function public.badges_of(p_user uuid) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.badge, 'at', b.at, 'backfill', b.backfill, 'boards', x.boards) order by l.ord), '[]'::jsonb)
  from public.badges b
  join public.badge_list() l on l.id = b.badge
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('drill', d.drill, 'duration_ms', d.duration_ms) order by d.ord), '[]'::jsonb) as boards
    from public.boards() d
    where exists (
      select 1 from public.badge_runs r
      where r.user_id = b.user_id and r.badge = b.badge and r.drill = d.drill and r.duration_ms = d.duration_ms)
  ) x
  where b.user_id = p_user
$$;

revoke execute on function public.badge_shown(uuid, text), public.badges_of(uuid)
  from public, anon, authenticated, service_role;

-- As in 20261204000015_avatars_own.sql, with the player's badges.
create or replace function public.profile_page(p_handle text) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object(
    'id', p.id, 'handle', p.handle, 'avatar_url', public.avatar_shown(p.id, p.avatar_url), 'bio', p.bio, 'country', p.country,
    'socials', p.socials,
    'setup', case when p.show_setup then p.setup end,
    'finder', case when p.show_finder then p.finder end,
    'banner', b.banner,
    'banner_file', case when b.banner = 'custom'
      then jsonb_build_object('ext', p.banner_ext, 'v', floor(extract(epoch from p.banner_at) * 1000)::bigint) end,
    'created_at', p.created_at,
    'runs', s.runs, 'played_ms', s.played_ms, 'drills', s.drills,
    'badges', public.badges_of(p.id))
  from public.profiles p
  cross join lateral (
    select case
      when p.banner = 'custom' then case when p.banner_ext is not null and not p.banner_hidden then 'custom' end
      else public.banner_shown(p.id, p.banner, p.banner_hidden)
    end as banner
  ) b
  cross join lateral (
    select count(*) as runs, coalesce(sum(r.played_ms), 0) as played_ms, count(distinct r.drill) as drills
    from public.runs r where r.user_id = p.id
  ) s
  where p.handle = lower(p_handle) and not p.banned
$$;

revoke execute on function public.profile_page(text) from public, anon, authenticated;
grant execute on function public.profile_page(text) to anon, authenticated, service_role;

-- The boards as in 20261204000002_functions.sql, each row with its badge (badge_shown) after the same
-- 12 columns in the same order; an app that reads the columns by name sees no change. A new result
-- type needs a drop, and the drop loses the grants: they are stated again below. The page is cut
-- first, so badge_shown runs for the returned rows only.
drop function public.board_page(text, integer, timestamptz, integer, integer);
drop function public.board_rank(text, integer, timestamptz, uuid);

-- A page of a board: p_limit rows (held to 1..100, 100 when null) after the first p_offset.
create function public.board_page(p_drill text, p_duration_ms integer, p_since timestamptz, p_limit integer, p_offset integer)
  returns table (rank bigint, total bigint, user_id uuid, handle text, avatar_url text, country text, run_id uuid,
    score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean, badge text)
  language sql stable security definer set search_path = ''
  as $$
  select b.rank, b.total, b.user_id, b.handle, b.avatar_url, b.country, b.run_id, b.score, b.accuracy, b.cm360, b.at,
    b.has_log, public.badge_shown(b.user_id, p.badge)
  from (
    select * from public.board_ranked(p_drill, p_duration_ms, p_since) r
    order by r.rank
    limit greatest(1, least(coalesce(p_limit, 100), 100))
    offset greatest(coalesce(p_offset, 0), 0)
  ) b
  join public.profiles p on p.id = b.user_id
  order by b.rank
$$;

-- A player's row of a board, if they are on it.
create function public.board_rank(p_drill text, p_duration_ms integer, p_since timestamptz, p_user uuid)
  returns table (rank bigint, total bigint, user_id uuid, handle text, avatar_url text, country text, run_id uuid,
    score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean, badge text)
  language sql stable security definer set search_path = ''
  as $$
  select b.rank, b.total, b.user_id, b.handle, b.avatar_url, b.country, b.run_id, b.score, b.accuracy, b.cm360, b.at,
    b.has_log, public.badge_shown(b.user_id, p.badge)
  from (select * from public.board_ranked(p_drill, p_duration_ms, p_since) r where r.user_id = p_user) b
  join public.profiles p on p.id = b.user_id
$$;

revoke execute on function public.board_page(text, integer, timestamptz, integer, integer),
  public.board_rank(text, integer, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.board_page(text, integer, timestamptz, integer, integer),
  public.board_rank(text, integer, timestamptz, uuid)
  to anon, authenticated, service_role;

-- The launch backfill ---------------------------------------------------------------------------------

-- Current standings and closed seasons, then every shown player 1000 at a time.
select public.award_ranks(now());

do $$
declare
  cursor_id uuid;
begin
  loop
    cursor_id := public.award_sweep(cursor_id, 1000);
    exit when cursor_id is null;
  end loop;
end $$;

-- dev: the owner (nexus) and ayk, by user id; an id without a profile grants nothing. No supporter:
-- nothing earns it yet.
insert into public.badges (user_id, badge)
select p.id, 'dev' from public.profiles p
where p.id in ('acd8b178-3489-4580-a67f-cc5afaf1a18a', '1f834170-a0c2-4fcb-9a55-190b85a81993')
on conflict do nothing;

-- Every row so far came from the backfill: its time is the launch, not when it was earned.
update public.badges set backfill = true;

reset lock_timeout;
