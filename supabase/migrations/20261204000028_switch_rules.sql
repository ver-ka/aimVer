-- aimver switching rework: the boards count only new-rules switching runs.
--
-- Both switching drills were reworked (src/sim, SWITCH_RULES = 2): a new run carries `switchRules: 2` in its
-- summary (public.runs.data), an older one does not. Old switch flicking scores are points in the thousands
-- and new ones are kills in the dozens, so an old run must leave the six switching boards (14..19). It is
-- hidden, not deleted (reversible: the row, its log and its summary stay as they were): a switching run counts
-- only when `(r.data->>'switchRules') = '2'`. A summary that stores the number 2 reads back as the text '2';
-- a run without it reads back null, which is not '2'. Any other drill is untouched.
--
-- The board rule is spelled out in several functions, so this file replaces five, each with that one condition
-- added to its latest body and nothing else changed:
-- - public.counted(r) (20261204000002_functions.sql): the profile's series (profile_series), a run's page
--   (public_run) and a log's readability (private.log_readable) read it.
-- - public.board_window() (20261204000015_avatars_own.sql): every board read spells the rule out rather than
--   calling counted() (a definer function is never inlined, see 000002), through board_ranked(): board_page,
--   board_rank, top_score and profile_bests, and the seasons' podiums and the badges' ranks. The banners'
--   ranks_within() is gone (000023).
-- - public.best_score() and public.stale_logs() (20261204000006_held_bests.sql): a player's best decides
--   whether a new run keeps its log, and which logs the cleanup removes. Left alone, an old switch flicking
--   best of thousands of points would outrank every new run, so the new run would store no log and the
--   cleanup would remove the new best's log as stale. Now an older-rules run is no best, and stale_logs does
--   not list its log either: it stays, so the hide is reversible.
-- - public.profile_recent() (20261204000002_functions.sql, never redefined): a listed run must open, and an older
--   switching run's page answers null now (public_run reads counted()), so it leaves the list too.
-- profile_activity() counts every run of a player, on a board or not, and is left as it is.
--
-- Grants: create or replace keeps each function's privileges (counted and board_window to nobody, best_score
-- and stale_logs to service_role, profile_recent to the public reads' roles), so none is stated again; a test holds their ACLs, owners, security definer,
-- volatility and search_path equal before and after this file.
--
-- Applied live through the SQL editor, like the earlier ones, only when the owner says go (migration first, then
-- the push); the schema_migrations row is inserted then, not here.

-- A migration that waits on a lock gives up after five seconds, rather than queue reads behind it.
set lock_timeout = '5s';

-- Internal: the rule for a counted run, as in 000002, and a switching run only of the current rules. The
-- coalesce keeps the answer false, not null, for a switching run without the key (null = '2' is null).
create or replace function public.counted(r public.runs) returns boolean
  language sql stable security definer set search_path = ''
  as $$
  select r.verified and not r.held and not r.hidden and public.on_board(r.drill, r.duration_ms) and public.shown(r.user_id)
    and (r.drill not in ('switchtrack', 'switchflick') or coalesce((r.data->>'switchRules') = '2', false))
$$;

-- As in 20261204000015_avatars_own.sql, with the switching condition.
create or replace function public.board_window(p_drill text, p_duration_ms integer, p_since timestamptz, p_until timestamptz)
  returns table (rank bigint, total bigint, user_id uuid, handle text, avatar_url text, country text, run_id uuid,
    score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean)
  language sql stable security definer set search_path = ''
  as $$
  select row_number() over w, count(*) over (), b.user_id, p.handle, public.avatar_shown(p.id, p.avatar_url), p.country, b.id, b.score,
    b.accuracy, b.cm360, b.at, b.log_path is not null
  from (
    select distinct on (r.user_id) r.user_id, r.id, r.score, r.accuracy, r.cm360, r.at, r.log_path
    from public.runs r
    where r.drill = p_drill and r.duration_ms = p_duration_ms and r.verified and not r.held and not r.hidden
      and public.on_board(p_drill, p_duration_ms) and (p_since is null or r.at >= p_since)
      and (p_until is null or r.at < p_until)
      and (r.drill not in ('switchtrack', 'switchflick') or (r.data->>'switchRules') = '2')
    order by r.user_id, r.score desc, r.at, r.id
  ) b
  join public.profiles p on p.id = b.user_id and not p.banned
  window w as (order by b.score desc, b.at, b.id)
  order by 1
$$;

-- As in 20261204000006_held_bests.sql, with the switching condition.
create or replace function public.best_score(p_user uuid, p_drill text, p_duration_ms integer, p_since timestamptz) returns double precision
  language sql stable security definer set search_path = ''
  as $$
  select max(r.score) from public.runs r
  where r.user_id = p_user and r.drill = p_drill and r.duration_ms = p_duration_ms and r.verified and not r.hidden and not r.held
    and (r.drill not in ('switchtrack', 'switchflick') or (r.data->>'switchRules') = '2')
    and (p_since is null or r.at >= p_since)
$$;

-- As in 20261204000006_held_bests.sql: the bests count only current-rules switching runs, and an older-rules
-- switching run's log is never listed (it is kept for the look that may undo this).
create or replace function public.stale_logs(p_week_start timestamptz, p_limit integer)
  returns table (user_id uuid, run_id uuid, log_path text)
  language sql stable security definer set search_path = ''
  as $$
  with bests as (
    (select distinct on (r.user_id, r.drill, r.duration_ms) r.user_id, r.id
     from public.runs r where r.verified and not r.hidden and not r.held
       and (r.drill not in ('switchtrack', 'switchflick') or (r.data->>'switchRules') = '2')
     order by r.user_id, r.drill, r.duration_ms, r.score desc, r.at, r.id)
    union
    (select distinct on (r.user_id, r.drill, r.duration_ms) r.user_id, r.id
     from public.runs r where r.verified and not r.hidden and not r.held and r.at >= p_week_start
       and (r.drill not in ('switchtrack', 'switchflick') or (r.data->>'switchRules') = '2')
     order by r.user_id, r.drill, r.duration_ms, r.score desc, r.at, r.id)
  )
  select r.user_id, r.id, r.log_path from public.runs r
  where r.log_path is not null and not r.held
    and (r.drill not in ('switchtrack', 'switchflick') or (r.data->>'switchRules') = '2')
    and not exists (select 1 from bests b where b.user_id = r.user_id and b.id = r.id)
  order by r.user_id, r.id
  limit greatest(coalesce(p_limit, 0), 0)
$$;

-- As in 20261204000002_functions.sql, with the switching condition: a listed run opens.
create or replace function public.profile_recent(p_user uuid)
  returns table (run_id uuid, drill text, duration_ms integer, score double precision, accuracy double precision,
    cm360 double precision, at timestamptz, has_log boolean, held boolean)
  language sql stable security definer set search_path = ''
  as $$
  select r.id, r.drill, r.duration_ms, r.score, r.accuracy, r.cm360, r.at, r.log_path is not null, r.held
  from public.runs r
  where r.user_id = p_user and public.shown(p_user)
    and r.verified and not r.hidden and public.on_board(r.drill, r.duration_ms)
    and (not r.held or p_user = (select auth.uid()))
    and (r.drill not in ('switchtrack', 'switchflick') or (r.data->>'switchRules') = '2')
  order by r.at desc, r.id desc
  limit 10
$$;

reset lock_timeout;
