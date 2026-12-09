-- aimver accounts: the daily challenge. Each UTC day has a numbered daily (day 1 is the epoch's day,
-- src/daily/def.ts); its runs go on that day's daily board and count toward the player's streak.
--
-- A daily run is stored in public.runs as an unverified run (its summary carries the daily label), so no
-- drill board, best, season or banner ever sees it: they all read verified runs. The server's verdict on
-- it lives here, in public.daily_runs: one row per daily run the server verified, with the daily's
-- number (`day`, from the run's signed ticket, so a run started before midnight counts for the day it
-- started), its numbers and `held` (an inhuman log, or a score over the day's top). The row goes with
-- its run (on delete cascade) and with the account.
--
-- The rules (the fake, src/account/fake/daily.ts, keeps them; supabase/tests/daily.test.ts holds them):
-- - The daily board of a day: one row per shown player (a profile, not banned), their best row of the
--   day that is not held and whose run is neither hidden nor verified (a daily run is stored unverified;
--   a row whose run is verified points at a drill run, which never counts here), by (score desc, at asc,
--   run_id asc), ranked by
--   row_number() in that order, with the board's size. The 12 columns of board_page, in order, with
--   has_log always false (a daily run keeps no log).
-- - The streak: the distinct days of the player's rows whose run is not hidden, held ones included (a
--   streak measures showing up), as gaps and islands: the longest run of consecutive days (best), the
--   last day and the run ending on it. A player who is not shown has (0, null, 0). The SQL returns these
--   raw facts and the browser works out the current streak against today's number (currentStreak),
--   so the SQL needs no epoch. The rule is streakOf of src/daily/streak.ts; its STREAK_CASES run here too.
--
-- Clients read only through daily_page (a page of a board, board_page's limit and offset), daily_me
-- (a player's row on a board and their streak); a signed-in player reads their own played days and ranks
-- through daily_days (the daily page's calendar), which answers the caller alone. They have nothing on the table: RLS is on, every grant
-- revoked, no policies. The server (service role) writes through daily_write (once per run) and reads
-- through daily_top, daily_best, daily_verdict and daily_rank. daily_window and daily_streak are internal.
--
-- Releasing a held daily run (owner, SQL editor; there is no review UI and no stored log). It must
-- return exactly one row; none means a mistyped id, and nothing changed:
--   update public.daily_runs set held = false where user_id = '<user id>' and run_id = '<run id>'
--     returning user_id, run_id, day, score, held;
-- A released run whose runs row is hidden still stays off the board. Hiding a daily run is hiding its
-- runs row (runs.hidden), as for any run.
--
-- An app deployed before this migration keeps working on it: it never reads daily_runs, and every
-- function here is a new name; nothing existing is replaced. The table's foreign key takes a short
-- SHARE ROW EXCLUSIVE lock on public.runs, which reads never wait for but run writes (submissions,
-- sync pushes) do; a lock it cannot get in 5 s fails the migration (lock_timeout) rather than hold the
-- site's run writes queued behind it. The migration is one transaction, so a failure leaves nothing:
-- rerun it then.

set lock_timeout = '5s';

create table public.daily_runs (
  user_id uuid not null,
  run_id uuid not null,
  day integer not null check (day between 1 and 100000),
  at timestamptz not null,
  score double precision not null check (score > '-infinity' and score < 'infinity'),
  accuracy double precision not null check (accuracy > '-infinity' and accuracy < 'infinity'),
  cm360 double precision not null check (cm360 > '-infinity' and cm360 < 'infinity'),
  held boolean not null default false,
  primary key (user_id, run_id),
  foreign key (user_id, run_id) references public.runs (user_id, id) on delete cascade
);
-- Each player's best row of a day in one ordered pass (the board rule's distinct on), as runs_rank.
create index daily_runs_board on public.daily_runs (day, user_id, score desc, at, run_id) where not held;
create index daily_runs_user on public.daily_runs (user_id, day);
-- The hidden runs, few, for daily_days (it finds a day's rows whose run is hidden through it rather than
-- looking up every row's run). Built under the same lock as the foreign key below takes on runs.
create index runs_hidden on public.runs (user_id, id) where hidden;

alter table public.daily_runs enable row level security;
revoke all on public.daily_runs from anon, authenticated;

-- Internal: the daily board of p_day (the rule above). As board_window, the shown player comes by the
-- join (after the distinct on, which keeps or drops a player's rows together) rather than shown() per
-- row; the hidden flag by the run's primary key.
create function public.daily_window(p_day integer)
  returns table (rank bigint, total bigint, user_id uuid, handle text, avatar_url text, country text, run_id uuid,
    score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean)
  language sql stable security definer set search_path = ''
  as $$
  select row_number() over w, count(*) over (), b.user_id, p.handle, public.avatar_shown(p.id, p.avatar_url), p.country,
    b.run_id, b.score, b.accuracy, b.cm360, b.at, false
  from (
    select distinct on (d.user_id) d.user_id, d.run_id, d.score, d.accuracy, d.cm360, d.at
    from public.daily_runs d
    join public.runs r on r.user_id = d.user_id and r.id = d.run_id and not r.hidden and not r.verified
    where d.day = p_day and not d.held
    order by d.user_id, d.score desc, d.at, d.run_id
  ) b
  join public.profiles p on p.id = b.user_id and not p.banned
  window w as (order by b.score desc, b.at, b.run_id)
  order by 1
$$;

-- Internal: the player's streak (the rule above). Always one row.
create function public.daily_streak(p_user uuid) returns table (best integer, last_day integer, last_run integer)
  language sql stable security definer set search_path = ''
  as $$
  with days as (
    select distinct d.day
    from public.daily_runs d
    join public.runs r on r.user_id = d.user_id and r.id = d.run_id and not r.hidden
    where d.user_id = p_user and exists (select 1 from public.profiles p where p.id = p_user and not p.banned)
  ), islands as (
    select max(x.day) as last, count(*)::integer as len
    from (select days.day, days.day - row_number() over (order by days.day) as grp from days) x
    group by x.grp
  )
  select coalesce(max(i.len), 0)::integer, max(i.last)::integer,
    coalesce((select j.len from islands j order by j.last desc limit 1), 0)::integer
  from islands i
$$;

revoke execute on function public.daily_window(integer), public.daily_streak(uuid)
  from public, anon, authenticated, service_role;

-- Public reads -------------------------------------------------------------------------------

-- A page of a daily board: p_limit rows (held to 1..100, 100 when null) after the first p_offset.
create function public.daily_page(p_day integer, p_limit integer, p_offset integer)
  returns table (rank bigint, total bigint, user_id uuid, handle text, avatar_url text, country text, run_id uuid,
    score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean)
  language sql stable security definer set search_path = ''
  as $$
  select * from public.daily_window(p_day) w
  order by w.rank
  limit greatest(1, least(coalesce(p_limit, 100), 100))
  offset greatest(coalesce(p_offset, 0), 0)
$$;

-- A player's row of a daily board (null when they are not on it) and their streak:
-- { "row": { rank, total, user_id, handle, avatar_url, country, run_id, score, accuracy, cm360, at, has_log } | null,
--   "streak": { best, last_day, last_run } }.
create function public.daily_me(p_day integer, p_user uuid) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object(
    'row', (select to_jsonb(w) from public.daily_window(p_day) w where w.user_id = p_user),
    'streak', (select jsonb_build_object('best', s.best, 'last_day', s.last_day, 'last_run', s.last_run)
               from public.daily_streak(p_user) s))
$$;

-- The days of p_from to p_to the caller played (the streak's days: their rows whose run is not hidden,
-- held ones included; none for a player not shown), each with their rank on that day's board and its
-- size, or nulls when none of the day's rows ranks (all held). The daily page's calendar. It answers the
-- signed-in caller alone: for any other p_user (or no session) it returns no rows, so no one learns
-- another player's held days; anon cannot call it. A span is 42 days at most (a month's grid), the rest
-- is cut.
--
-- The rank is daily_window's, worked out without building each board (a month of boards at 20000
-- players a day would take seconds): the caller's best counted row of each day (`mine`), then each
-- player's best row of those days read in daily_runs_board's order (`raw`, a stream with no sort). A row
-- whose run is hidden is rare: they are found through runs_hidden, and the players with one on a day
-- (`bad`) have their best counted row of it found again (`fixed`). The rank is 1 plus the shown players
-- whose best comes before the caller's in (score desc, at, run_id), and the total is the shown players
-- (`shown`, the profiles read once).
--
-- The invariant it rests on: a daily row's run is never a verified one. The server refuses a run id
-- already verified as ticket_used, so a daily verdict is only written for an unverified run; the one way
-- round it is a player reusing a board ticket on their own daily run's id, which can only cost that
-- player their own row (accepted). daily_window still checks `not r.verified`; daily_days does not look
-- for verified runs, since doing so would walk every ranked drill run.
create function public.daily_days(p_user uuid, p_from integer, p_to integer)
  returns table (day integer, rank bigint, total bigint)
  language sql stable security definer set search_path = ''
  as $$
  with played as (
    select distinct d.day
    from public.daily_runs d
    join public.runs r on r.user_id = d.user_id and r.id = d.run_id and not r.hidden
    where p_user = (select auth.uid())
      and d.user_id = p_user and d.day between p_from and least(p_to, p_from + 41)
      and exists (select 1 from public.profiles p where p.id = p_user and not p.banned)
  ), mine as (
    select distinct on (d.day) d.day, d.score, d.at, d.run_id
    from public.daily_runs d
    join public.runs r on r.user_id = d.user_id and r.id = d.run_id and not r.hidden and not r.verified
    where d.user_id = p_user and not d.held and d.day in (select played.day from played)
    order by d.day, d.score desc, d.at, d.run_id
  ), bad as (
    select e.day, e.user_id, e.run_id
    from public.runs r
    join public.daily_runs e on e.user_id = r.user_id and e.run_id = r.id
    where r.hidden and e.day = any(array(select mine.day from mine)) and not e.held
  ), raw as (
    select distinct on (d.day, d.user_id) d.day, d.user_id, d.score, d.at, d.run_id
    from public.daily_runs d
    where d.day = any(array(select mine.day from mine)) and not d.held
    order by d.day, d.user_id, d.score desc, d.at, d.run_id
  ), fixed as (
    select distinct on (d.day, d.user_id) d.day, d.user_id, d.score, d.at, d.run_id
    from public.daily_runs d
    where (d.day, d.user_id) in (select bad.day, bad.user_id from bad) and not d.held
      and (d.user_id, d.run_id) not in (select bad.user_id, bad.run_id from bad)
    order by d.day, d.user_id, d.score desc, d.at, d.run_id
  ), best as (
    select raw.day, raw.user_id, raw.score, raw.at, raw.run_id from raw
    where (raw.day, raw.user_id) not in (select bad.day, bad.user_id from bad)
    union all
    select fixed.day, fixed.user_id, fixed.score, fixed.at, fixed.run_id from fixed
  ), shown as materialized (
    -- the shown players, read once and hashed: checked per row by index, they cost a lookup a row
    select p.id from public.profiles p where not p.banned
  ), ranks as (
    select b.day, 1 + count(*) filter (where b.score > m.score or (b.score = m.score and (b.at, b.run_id) < (m.at, m.run_id))) as rank,
      count(*) as total
    from best b
    join mine m on m.day = b.day
    where b.user_id in (select shown.id from shown)
    group by b.day
  )
  select p.day, k.rank, k.total
  from played p
  left join ranks k on k.day = p.day
  order by p.day
$$;

revoke execute on function public.daily_page(integer, integer, integer), public.daily_me(integer, uuid),
  public.daily_days(uuid, integer, integer)
  from public, anon, authenticated;
grant execute on function public.daily_page(integer, integer, integer), public.daily_me(integer, uuid)
  to anon, authenticated, service_role;
grant execute on function public.daily_days(uuid, integer, integer) to authenticated, service_role;

-- The server's -------------------------------------------------------------------------------

-- A daily run's verdict, from the columns of public.daily_runs in p_row (user_id is not taken from it;
-- held is false when absent). Its run must be stored first (the foreign key). Once per run: true when
-- the row is new, false when the run had one already (left alone).
create function public.daily_write(p_user uuid, p_row jsonb) returns boolean
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  n integer;
begin
  insert into public.daily_runs (user_id, run_id, day, at, score, accuracy, cm360, held)
  select p_user, x.run_id, x.day, x.at, x.score, x.accuracy, x.cm360, coalesce(x.held, false)
  from jsonb_populate_record(null::public.daily_runs, p_row) x
  on conflict (user_id, run_id) do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- The #1 score of a daily board (null when it is empty) and its size. Always one row.
create function public.daily_top(p_day integer) returns table (top double precision, total bigint)
  language sql stable security definer set search_path = ''
  as $$
  select max(w.score), count(*) from public.daily_window(p_day) w
$$;

-- A player's best score of a day over their rows that are not held and whose run is neither hidden nor
-- verified (the board's rows); null for none.
create function public.daily_best(p_user uuid, p_day integer) returns double precision
  language sql stable security definer set search_path = ''
  as $$
  select max(d.score)
  from public.daily_runs d
  join public.runs r on r.user_id = d.user_id and r.id = d.run_id and not r.hidden and not r.verified
  where d.user_id = p_user and d.day = p_day and not d.held
$$;

-- A daily run's stored verdict, its day and held flag; no row when the run has no daily row. The
-- server answers a retry from it, and refuses a run id that already has a verdict of another day.
create function public.daily_verdict(p_user uuid, p_run uuid) returns table (day integer, held boolean)
  language sql stable security definer set search_path = ''
  as $$
  select d.day, d.held from public.daily_runs d where d.user_id = p_user and d.run_id = p_run
$$;

-- A player's rank on a daily board and its size; no row when they are not on it.
create function public.daily_rank(p_day integer, p_user uuid) returns table (rank bigint, total bigint)
  language sql stable security definer set search_path = ''
  as $$
  select w.rank, w.total from public.daily_window(p_day) w where w.user_id = p_user
$$;

revoke execute on function public.daily_write(uuid, jsonb), public.daily_top(integer), public.daily_best(uuid, integer),
  public.daily_verdict(uuid, uuid), public.daily_rank(integer, uuid)
  from public, anon, authenticated;
grant execute on function public.daily_write(uuid, jsonb), public.daily_top(integer), public.daily_best(uuid, integer),
  public.daily_verdict(uuid, uuid), public.daily_rank(integer, uuid)
  to service_role;

reset lock_timeout;
