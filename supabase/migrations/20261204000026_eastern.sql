-- aimver Eastern time: the day boundaries the database counts turn at midnight in New York.
--
-- Every day a player sees (the daily, the boards' day and week, the profile's activity heatmap, the
-- seasons) turns at midnight America/New_York, the same instant for every viewer; the app and the fake
-- backend already count Eastern days and Eastern months. This migration brings the last three SQL
-- functions that bucketed by UTC in line, each replaced with its latest body and only its bucketing
-- changed ('utc' to 'America/New_York', and the beta cutoff of badges_due); the clamp values, the first season, the return types, security
-- definer, search_path, volatility and language are as they were:
-- - public.profile_activity(uuid, date) (20261204000002_functions.sql): runs per Eastern day. The clamp
--   to [2026-01-01 00:00 UTC, now + 24 hours] stays as it is; the floor is the evening of 31 Dec there.
-- - public.season_podiums_at(timestamptz) (20261204000014_seasons.sql): the seasons are the Eastern
--   months from 2026-12 (the first season's timestamp '2026-12-01 00:00:00' is now read as Eastern wall
--   time), each from midnight on its 1st in New York to midnight on the next 1st (a DST month is a
--   different number of hours, which is what the zone arithmetic gives). season_podiums() calls it.
-- - public.award_ranks(timestamptz) (20261204000020_badges.sql): the podium badges' seasons, the same
--   months as season_podiums_at.
--
-- - public.badges_due(uuid) (20261204000020_badges.sql): the beta badge closes at midnight on new year's
--   eve in New York, '2027-01-01 05:00:00+00', not at 00:00 UTC, so a player who joins on 31 Dec after 7 pm
--   Eastern (whose profile says joined 2026-12-31) still gets it. src/account/badges.ts has the same instant.
--
-- No season has finished yet (the first is 2026-12), so no stored podium or badge changes. The daily's
-- SQL (20261204000021_daily.sql) never compares a date to the clock and is unchanged. The per-account
-- upload caps (banner, avatar and supporter limits: 20261204000009, 000013, 000024) keep their
-- `now() at time zone 'utc'` day on purpose: they are not a day the player sees. Those stay UTC.
--
-- Grants: create or replace keeps a function's privileges, so none is stated again. profile_activity
-- stays executable by anon, authenticated and service_role (000002); season_podiums_at stays revoked
-- from everyone (000014); award_ranks stays executable by service_role only (000020); badges_due stays revoked from everyone (000020). A test holds
-- every function's ACL equal before and after this file (supabase/tests/seasons.test.ts).
--
-- Applied live through the SQL editor, like the earlier ones; the schema_migrations row is inserted
-- then, not here.

-- A migration that waits on a lock gives up after five seconds, rather than queue reads behind it.
set lock_timeout = '5s';

-- Runs per Eastern day from p_since, over every run of a shown player (pre-flight N13).
create or replace function public.profile_activity(p_user uuid, p_since date) returns table (day date, runs integer)
  language sql stable security definer set search_path = ''
  as $$
  select d.day, count(*)::integer
  from (
    select (greatest(timestamptz '2026-01-01 00:00:00+00', least(r.at, now() + interval '24 hours')) at time zone 'America/New_York')::date as day
    from public.runs r
    where r.user_id = p_user and public.shown(p_user)
  ) d
  where d.day >= p_since
  group by d.day
  order by d.day
$$;

-- Internal: the podiums of every season finished by p_now. These are the Eastern months from 2026-12-01
-- whose end is at or before p_now, each with each board's top 3 by board_window over the month.
-- Newest month first, then the boards in order, then rank. The months are counted in New York whatever
-- the session's time zone.
create or replace function public.season_podiums_at(p_now timestamptz)
  returns table (month date, drill text, duration_ms integer, rank integer, user_id uuid, handle text, avatar_url text,
    score double precision)
  language sql stable security definer set search_path = ''
  as $$
  select m.start::date, b.drill, b.duration_ms, x.rank::integer, x.user_id, x.handle, x.avatar_url, x.score
  from (
    select s as start
    from generate_series(timestamp '2026-12-01 00:00:00', p_now at time zone 'America/New_York', interval '1 month') s
    where s + interval '1 month' <= p_now at time zone 'America/New_York'
  ) m
  cross join public.boards() b
  cross join lateral public.board_window(b.drill, b.duration_ms, m.start at time zone 'America/New_York',
    (m.start + interval '1 month') at time zone 'America/New_York') x
  where x.rank <= 3
  order by m.start desc, b.ord, x.rank
$$;

-- In the cron and the backfill: first for each all-time board's #1, and podium
-- for each board's top 3 of every season finished by p_now (the months of season_podiums_at, read
-- from board_window for the run). The number of new badges.
create or replace function public.award_ranks(p_now timestamptz) returns integer
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  added integer := 0;
  x record;
begin
  for x in
    select w.user_id, w.run_id, b.drill, b.duration_ms
    from public.boards() b
    cross join lateral public.board_window(b.drill, b.duration_ms, null, null) w
    where w.rank = 1
    order by b.ord
  loop
    if public.badge_grant(x.user_id, 'first', x.run_id, x.drill, x.duration_ms) then
      added := added + 1;
    end if;
  end loop;
  for x in
    select w.user_id, w.run_id, b.drill, b.duration_ms
    from (
      select s as start
      from generate_series(timestamp '2026-12-01 00:00:00', p_now at time zone 'America/New_York', interval '1 month') s
      where s + interval '1 month' <= p_now at time zone 'America/New_York'
    ) m
    cross join public.boards() b
    cross join lateral public.board_window(b.drill, b.duration_ms, m.start at time zone 'America/New_York',
      (m.start + interval '1 month') at time zone 'America/New_York') w
    where w.rank <= 3
    order by m.start, b.ord, w.rank
  loop
    if public.badge_grant(x.user_id, 'podium', x.run_id, x.drill, x.duration_ms) then
      added := added + 1;
    end if;
  end loop;
  return added;
end $$;

-- Who joined before 2027 in New York (the beta badge); the body of 000020 with its cutoff moved to 05:00 UTC.
create or replace function public.badges_due(p_user uuid)
  returns table (badge text, run_id uuid, drill text, duration_ms integer)
  language sql stable security definer set search_path = ''
  as $$
  with due as (
    select 'perfect' as badge, r.id as run_id, r.drill, r.duration_ms
    from public.runs r
    where r.user_id = p_user and r.verified and not r.held and not r.hidden
      and r.accuracy >= 1 and r.consistency > 90 and r.duration_ms = 60000 and r.drill in ('gridshot', 'precision')
    union all
    select 'beta', null, null, null
    from public.profiles p
    where p.id = p_user and p.created_at < timestamptz '2027-01-01 05:00:00+00'
  )
  select due.* from due join public.badge_list() l on l.id = due.badge order by l.ord, due.run_id
$$;

reset lock_timeout;
