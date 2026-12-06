-- aimver accounts: seasons. Each UTC month from December 2026 is a season, named `yyyy-mm`
-- (src/account/periods.ts). Once its month has ended, a season's podiums are each board's top 3 by the
-- board rule over that month's runs. The fake (seasonStandings in src/account/fake/state.ts) keeps
-- the same rules.
--
-- One rule counts every board. board_window is board_ranked's body over a window [p_since, p_until),
-- with either end open when null. board_ranked becomes board_window with no end and keeps its
-- signature and columns, so the boards, the bests, the banners and the server's top read as before,
-- and an app deployed before this migration works on it unchanged. The `this month` board is
-- board_page with p_since at 00:00 UTC on the 1st, and needs nothing here.
--
-- Podiums are worked out when they are read, never stored. A player banned after the month, or a run
-- hidden after it, leaves the podium as it leaves every board. season_podiums() is the public read.
-- It is season_podiums_at(now()), and the tests set that instant (supabase/tests/seasons.test.ts).
-- Each month walks its board's runs_rank index as a board read does (at is not a leading column),
-- so a read costs one board read per finished month and board.

-- Internal: the board rule over [p_since, p_until), either end open when null. One row per player:
-- their best counted run of the board inside the window by (score desc, at asc, id asc), ranked by
-- row_number() in that same order, with the board's size. This is board_ranked's body
-- (20261204000002_functions.sql explains its terms) plus the window's end.
create function public.board_window(p_drill text, p_duration_ms integer, p_since timestamptz, p_until timestamptz)
  returns table (rank bigint, total bigint, user_id uuid, handle text, avatar_url text, country text, run_id uuid,
    score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean)
  language sql stable security definer set search_path = ''
  as $$
  select row_number() over w, count(*) over (), b.user_id, p.handle, p.avatar_url, p.country, b.id, b.score,
    b.accuracy, b.cm360, b.at, b.log_path is not null
  from (
    select distinct on (r.user_id) r.user_id, r.id, r.score, r.accuracy, r.cm360, r.at, r.log_path
    from public.runs r
    where r.drill = p_drill and r.duration_ms = p_duration_ms and r.verified and not r.held and not r.hidden
      and public.on_board(p_drill, p_duration_ms) and (p_since is null or r.at >= p_since)
      and (p_until is null or r.at < p_until)
    order by r.user_id, r.score desc, r.at, r.id
  ) b
  join public.profiles p on p.id = b.user_id and not p.banned
  window w as (order by b.score desc, b.at, b.id)
  order by 1
$$;

-- The board rule from p_since (all time when null), as before: board_window with no end.
create or replace function public.board_ranked(p_drill text, p_duration_ms integer, p_since timestamptz)
  returns table (rank bigint, total bigint, user_id uuid, handle text, avatar_url text, country text, run_id uuid,
    score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean)
  language sql stable security definer set search_path = ''
  as $$
  select * from public.board_window(p_drill, p_duration_ms, p_since, null)
$$;

-- Internal: the podiums of every season finished by p_now. These are the UTC months from 2026-12-01
-- whose end is at or before p_now, each with each board's top 3 by board_window over the month.
-- Newest month first, then the boards in order, then rank. The months are counted in UTC whatever
-- the session's time zone.
create function public.season_podiums_at(p_now timestamptz)
  returns table (month date, drill text, duration_ms integer, rank integer, user_id uuid, handle text, avatar_url text,
    score double precision)
  language sql stable security definer set search_path = ''
  as $$
  select m.start::date, b.drill, b.duration_ms, x.rank::integer, x.user_id, x.handle, x.avatar_url, x.score
  from (
    select s as start
    from generate_series(timestamp '2026-12-01 00:00:00', p_now at time zone 'utc', interval '1 month') s
    where s + interval '1 month' <= p_now at time zone 'utc'
  ) m
  cross join public.boards() b
  cross join lateral public.board_window(b.drill, b.duration_ms, m.start at time zone 'utc',
    (m.start + interval '1 month') at time zone 'utc') x
  where x.rank <= 3
  order by m.start desc, b.ord, x.rank
$$;

-- The public read: the podiums of the seasons finished now.
create function public.season_podiums()
  returns table (month date, drill text, duration_ms integer, rank integer, user_id uuid, handle text, avatar_url text,
    score double precision)
  language sql stable security definer set search_path = ''
  as $$
  select * from public.season_podiums_at(now())
$$;

-- The internal ones to nobody (board_ranked's revoke of 20261204000002_functions.sql, stated again);
-- the public read to the API roles.
revoke execute on function public.board_window(text, integer, timestamptz, timestamptz), public.season_podiums_at(timestamptz),
  public.board_ranked(text, integer, timestamptz)
  from public, anon, authenticated, service_role;
revoke execute on function public.season_podiums() from public, anon, authenticated;
grant execute on function public.season_podiums() to anon, authenticated, service_role;
