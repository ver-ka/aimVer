-- aimver accounts: a held run counts for nothing until a look clears it, so it is no player's best
-- either. Before this, best_score and stale_logs counted held runs as bests: a held run above the
-- player's counted best kept the next counted run from storing its log (best_score), and the
-- cleanup removed the counted best's log as stale (stale_logs). Now both read bests over runs that
-- are verified, not hidden and not held, and a held run's own log is never stale, so its owner
-- (and a look at it) can still open it.

-- A player's best score of a board at or after p_since (all time when null), over verified runs
-- that are not hidden or held; null for none.
create or replace function public.best_score(p_user uuid, p_drill text, p_duration_ms integer, p_since timestamptz) returns double precision
  language sql stable security definer set search_path = ''
  as $$
  select max(r.score) from public.runs r
  where r.user_id = p_user and r.drill = p_drill and r.duration_ms = p_duration_ms and r.verified and not r.hidden and not r.held
    and (p_since is null or r.at >= p_since)
$$;

-- Stored logs whose run is not its player's best of its board, all time or since p_week_start;
-- bests by (score desc, at asc, id asc) over verified runs that are not hidden or held. A held
-- run's log is never listed.
create or replace function public.stale_logs(p_week_start timestamptz, p_limit integer)
  returns table (user_id uuid, run_id uuid, log_path text)
  language sql stable security definer set search_path = ''
  as $$
  with bests as (
    (select distinct on (r.user_id, r.drill, r.duration_ms) r.user_id, r.id
     from public.runs r where r.verified and not r.hidden and not r.held
     order by r.user_id, r.drill, r.duration_ms, r.score desc, r.at, r.id)
    union
    (select distinct on (r.user_id, r.drill, r.duration_ms) r.user_id, r.id
     from public.runs r where r.verified and not r.hidden and not r.held and r.at >= p_week_start
     order by r.user_id, r.drill, r.duration_ms, r.score desc, r.at, r.id)
  )
  select r.user_id, r.id, r.log_path from public.runs r
  where r.log_path is not null and not r.held
    and not exists (select 1 from bests b where b.user_id = r.user_id and b.id = r.id)
  order by r.user_id, r.id
  limit greatest(coalesce(p_limit, 0), 0)
$$;

-- create or replace keeps a function's privileges; they are stated again all the same.
revoke execute on function public.best_score(uuid, text, integer, timestamptz), public.stale_logs(timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.best_score(uuid, text, integer, timestamptz), public.stale_logs(timestamptz, integer)
  to service_role;
