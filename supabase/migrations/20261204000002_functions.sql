-- aimver accounts: the public reads (boards, profiles, runs) and the server's functions.
--
-- What is public (the fake backend, src/account/fake/backend.ts, keeps the same rules):
-- - A run is counted (boards, bests, series, run, log) when it is verified, not held, not hidden, on
--   a board, and its player has a profile and is not banned (public.counted).
-- - Nothing about a banned player is public: profile_page is null, activity and recent are empty,
--   and none of their runs or logs answer.
-- - profile_recent lists counted runs, plus the caller's own held runs (marked held), newest 10.
-- - Activity counts every run of a shown player (verified or not) per UTC day, its time clamped to
--   [2026-01-01, now + 1 day], since a client sets the time of the runs it pushes.
--
-- Every function here has definer rights and search_path ''; it revokes execute from public, anon
-- and authenticated by name, then grants it to the roles that call it: the public reads to anon,
-- authenticated and service_role (and private.log_readable, for the logs bucket's policy, to anon
-- and authenticated); the server's (submissions, writes, logs) to service_role alone;
-- the internal ones to nobody (their callers run as their owner). supabase/tests/schema.test.ts
-- holds the client allow-list, supabase/tests/functions.test.ts the server's.

-- Submissions: a pending ticket's claim, and the record of rejected ticket reuses.
--
-- claimed_at is when a submission last went ahead (submit_guard's 'ok'). A retry of a pending one
-- goes ahead again only once that claim is 60 seconds old (a lease), so two retries never verify the
-- same run at once.
alter table public.submissions add column claimed_at timestamptz not null default now();

-- A ticket reused for another run is refused ('ticket_used') and recorded here, so reuses count
-- toward the rate limits as submissions do. Rows past 24 hours are pruned by submit_guard. The
-- server alone reads and writes it; clients have nothing here (the default privileges of the
-- schema migration already withhold every grant).
create table public.ticket_reuses (
  user_id uuid not null references auth.users (id) on delete cascade,
  at timestamptz not null default now()
);
create index ticket_reuses_user on public.ticket_reuses (user_id, at desc);
alter table public.ticket_reuses enable row level security;
revoke all on public.ticket_reuses from anon, authenticated;

-- Each player's best run of a board in one ordered pass: the board rule's distinct on.
create index runs_rank on public.runs (drill, duration_ms, user_id, score desc, at, id)
  where verified and not held and not hidden;

-- Internal: the 13 boards, in the order of BOARDS in src/account/boards.ts.
create function public.boards() returns table (ord integer, drill text, duration_ms integer)
  language sql immutable security definer set search_path = ''
  as $$
  select * from (values
    (1, 'gridshot', 15000), (2, 'gridshot', 30000), (3, 'gridshot', 60000),
    (4, 'flicks', 15000), (5, 'flicks', 30000), (6, 'flicks', 60000),
    (7, 'precision', 15000), (8, 'precision', 30000), (9, 'precision', 60000),
    (10, 'tracking', 15000), (11, 'tracking', 30000), (12, 'tracking', 60000),
    (13, 'clusters', 120000)
  ) as b (ord, drill, duration_ms)
$$;

create function public.on_board(p_drill text, p_duration_ms integer) returns boolean
  language sql immutable security definer set search_path = ''
  as $$
  select exists (select 1 from public.boards() b where b.drill = p_drill and b.duration_ms = p_duration_ms)
$$;

-- Internal: a player whose runs may show (a profile, not banned).
create function public.shown(p_user uuid) returns boolean
  language sql stable security definer set search_path = ''
  as $$
  select exists (select 1 from public.profiles p where p.id = p_user and not p.banned)
$$;

-- Internal: the rule for a counted run.
create function public.counted(r public.runs) returns boolean
  language sql stable security definer set search_path = ''
  as $$
  select r.verified and not r.held and not r.hidden and public.on_board(r.drill, r.duration_ms) and public.shown(r.user_id)
$$;

-- Internal: the board rule, which every board read takes. One row per player, their best counted
-- run of the board at or after p_since (all time when null) by (score desc, at asc, id asc), ranked
-- by row_number() in that same order, with the board's size. It spells out counted() rather than
-- calling it per row (a definer function is never inlined; per row it made a read 15 times
-- slower): the flags in runs_rank's terms, the board checked once, and the shown player by the
-- join, which may come after the distinct on because it keeps or drops a player's runs together.
create function public.board_ranked(p_drill text, p_duration_ms integer, p_since timestamptz)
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
    order by r.user_id, r.score desc, r.at, r.id
  ) b
  join public.profiles p on p.id = b.user_id and not p.banned
  window w as (order by b.score desc, b.at, b.id)
  order by 1
$$;

revoke execute on function public.boards(), public.on_board(text, integer), public.shown(uuid), public.counted(public.runs),
  public.board_ranked(text, integer, timestamptz)
  from public, anon, authenticated, service_role;

-- Public reads -------------------------------------------------------------------------------

-- The profile of a handle (any case) as anyone sees it, with counts over every run the player
-- stored; null for none or a banned player. setup and finder only when the player shows them.
create function public.profile_page(p_handle text) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object(
    'id', p.id, 'handle', p.handle, 'avatar_url', p.avatar_url, 'bio', p.bio, 'country', p.country,
    'socials', p.socials,
    'setup', case when p.show_setup then p.setup end,
    'finder', case when p.show_finder then p.finder end,
    'created_at', p.created_at,
    'runs', s.runs, 'played_ms', s.played_ms, 'drills', s.drills)
  from public.profiles p
  cross join lateral (
    select count(*) as runs, coalesce(sum(r.played_ms), 0) as played_ms, count(distinct r.drill) as drills
    from public.runs r where r.user_id = p.id
  ) s
  where p.handle = lower(p_handle) and not p.banned
$$;

-- A page of a board: p_limit rows (held to 1..100, 100 when null) after the first p_offset.
create function public.board_page(p_drill text, p_duration_ms integer, p_since timestamptz, p_limit integer, p_offset integer)
  returns table (rank bigint, total bigint, user_id uuid, handle text, avatar_url text, country text, run_id uuid,
    score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean)
  language sql stable security definer set search_path = ''
  as $$
  select * from public.board_ranked(p_drill, p_duration_ms, p_since) b
  order by b.rank
  limit greatest(1, least(coalesce(p_limit, 100), 100))
  offset greatest(coalesce(p_offset, 0), 0)
$$;

-- A player's row of a board, if they are on it.
create function public.board_rank(p_drill text, p_duration_ms integer, p_since timestamptz, p_user uuid)
  returns table (rank bigint, total bigint, user_id uuid, handle text, avatar_url text, country text, run_id uuid,
    score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean)
  language sql stable security definer set search_path = ''
  as $$
  select * from public.board_ranked(p_drill, p_duration_ms, p_since) b where b.user_id = p_user
$$;

-- A player's all-time row on each board they are on, in board order.
create function public.profile_bests(p_user uuid)
  returns table (drill text, duration_ms integer, rank bigint, total bigint, run_id uuid, score double precision,
    accuracy double precision, cm360 double precision, at timestamptz, has_log boolean)
  language sql stable security definer set search_path = ''
  as $$
  select b.drill, b.duration_ms, x.rank, x.total, x.run_id, x.score, x.accuracy, x.cm360, x.at, x.has_log
  from public.boards() b
  cross join lateral public.board_ranked(b.drill, b.duration_ms, null) x
  where x.user_id = p_user
  order by b.ord
$$;

-- Runs per UTC day from p_since, over every run of a shown player (pre-flight N13).
create function public.profile_activity(p_user uuid, p_since date) returns table (day date, runs integer)
  language sql stable security definer set search_path = ''
  as $$
  select d.day, count(*)::integer
  from (
    select (greatest(timestamptz '2026-01-01 00:00:00+00', least(r.at, now() + interval '24 hours')) at time zone 'utc')::date as day
    from public.runs r
    where r.user_id = p_user and public.shown(p_user)
  ) d
  where d.day >= p_since
  group by d.day
  order by d.day
$$;

-- A player's newest 10 runs on a board: counted ones, and their own held ones for the player.
create function public.profile_recent(p_user uuid)
  returns table (run_id uuid, drill text, duration_ms integer, score double precision, accuracy double precision,
    cm360 double precision, at timestamptz, has_log boolean, held boolean)
  language sql stable security definer set search_path = ''
  as $$
  select r.id, r.drill, r.duration_ms, r.score, r.accuracy, r.cm360, r.at, r.log_path is not null, r.held
  from public.runs r
  where r.user_id = p_user and public.shown(p_user)
    and r.verified and not r.hidden and public.on_board(r.drill, r.duration_ms)
    and (not r.held or p_user = (select auth.uid()))
  order by r.at desc, r.id desc
  limit 10
$$;

-- The scores of a player's newest 200 counted runs of a board, oldest first.
create function public.profile_series(p_user uuid, p_drill text, p_duration_ms integer) returns table (score double precision)
  language sql stable security definer set search_path = ''
  as $$
  select s.score from (
    select r.score, r.at, r.id from public.runs r
    where r.user_id = p_user and r.drill = p_drill and r.duration_ms = p_duration_ms and public.counted(r)
    order by r.at desc, r.id desc
    limit 200
  ) s
  order by s.at, s.id
$$;

-- A counted run: its player's handle, the stored summary and its log's path; else null.
create function public.public_run(p_user uuid, p_id uuid) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object('handle', p.handle, 'data', r.data, 'log_path', r.log_path)
  from public.runs r join public.profiles p on p.id = r.user_id
  where r.user_id = p_user and r.id = p_id and public.counted(r)
$$;

revoke execute on function public.profile_page(text), public.board_page(text, integer, timestamptz, integer, integer),
  public.board_rank(text, integer, timestamptz, uuid), public.profile_bests(uuid), public.profile_activity(uuid, date),
  public.profile_recent(uuid), public.profile_series(uuid, text, integer), public.public_run(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.profile_page(text), public.board_page(text, integer, timestamptz, integer, integer),
  public.board_rank(text, integer, timestamptz, uuid), public.profile_bests(uuid), public.profile_activity(uuid, date),
  public.profile_recent(uuid), public.profile_series(uuid, text, integer), public.public_run(uuid, uuid)
  to anon, authenticated, service_role;

-- Whether a stored log may be read; the logs bucket's read policy (next migration) calls it as the
-- reader. In schema private, which the API does not expose, so it is no endpoint of its own. A log
-- is open while it is the log of a counted run: the path is `<user id>/<run id>.avl.gz`, read by
-- the primary key, and must be the run's log_path.
create schema private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated;

create function private.log_readable(p_path text) returns boolean
  language sql stable security definer set search_path = ''
  as $$
  select exists (
    select 1 from public.runs r
    where r.user_id = (case when p_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
                            then split_part(p_path, '/', 1)::uuid end)
      and r.id = (case when p_path ~ '^[^/]+/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.avl\.gz$'
                       then left(split_part(p_path, '/', 2), 36)::uuid end)
      and r.log_path = p_path and public.counted(r))
$$;
revoke execute on function private.log_readable(text) from public, anon, authenticated;
grant execute on function private.log_readable(text) to anon, authenticated;

-- The server's ----------------------------------------------------------------------------------

-- Whether a submission may go ahead, under a lock on the player so two at once take turns:
-- - the ticket already recorded for this player and run (a retry): 'done' once its outcome is set;
--   while it is pending, 'ok' (the claim renewed) when the last claim is 60 seconds old or more,
--   else 'pending' (the first is still at work: answer retry later);
-- - the player's submissions and recorded ticket reuses: one in the last 2 seconds gives
--   'too_fast', 1000 or more in the last 24 hours 'daily_cap';
-- - the ticket recorded for anything else: 'ticket_used', and the reuse is recorded;
-- - else the pending row is recorded: 'ok'.
-- The rate checks come before 'ticket_used' (pre-flight N17), and a reuse counts toward them, so
-- reusing a ticket is held to the same limits as submitting.
create function public.submit_guard(p_user uuid, p_ticket uuid, p_run uuid) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  s public.submissions;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('submit:' || p_user::text));
  select * into s from public.submissions where ticket_id = p_ticket;
  if s.ticket_id is not null and s.user_id = p_user and s.run_id = p_run then
    if s.outcome is not null then
      return 'done';
    end if;
    if s.claimed_at > now() - interval '60 seconds' then
      return 'pending';
    end if;
    update public.submissions set claimed_at = now() where ticket_id = p_ticket;
    return 'ok';
  end if;
  delete from public.ticket_reuses x where x.user_id = p_user and x.at <= now() - interval '24 hours';
  if exists (select 1 from public.submissions x where x.user_id = p_user and x.at > now() - interval '2 seconds')
     or exists (select 1 from public.ticket_reuses x where x.user_id = p_user and x.at > now() - interval '2 seconds') then
    return 'too_fast';
  end if;
  if (select count(*) from public.submissions x where x.user_id = p_user and x.at > now() - interval '24 hours')
     + (select count(*) from public.ticket_reuses x where x.user_id = p_user) >= 1000 then
    return 'daily_cap';
  end if;
  if s.ticket_id is not null then
    insert into public.ticket_reuses (user_id) values (p_user);
    return 'ticket_used';
  end if;
  insert into public.submissions (ticket_id, user_id, run_id) values (p_ticket, p_user, p_run);
  return 'ok';
end $$;

-- A pending submission's outcome; the first one set stays.
create function public.submit_finish(p_ticket uuid, p_outcome jsonb, p_detail jsonb) returns void
  language sql volatile security definer set search_path = ''
  as $$
  update public.submissions set outcome = p_outcome, detail = p_detail where ticket_id = p_ticket and outcome is null
$$;

-- A run the server writes, from the columns of public.runs in p_run (user_id and hidden are not
-- taken from it): inserted, or written over a stored row that is not verified, every column of it.
-- False when the stored row is verified and was left alone.
create function public.server_write_run(p_user uuid, p_run jsonb) returns boolean
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  n integer;
begin
  insert into public.runs as r (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified, held, log_path)
  select p_user, x.id, x.at, x.drill, x.duration_ms, x.played_ms, x.score, x.accuracy, x.cm360, x.data,
    coalesce(x.verified, false), coalesce(x.held, false), x.log_path
  from jsonb_populate_record(null::public.runs, p_run) x
  on conflict (user_id, id) do update set
    at = excluded.at, drill = excluded.drill, duration_ms = excluded.duration_ms, played_ms = excluded.played_ms,
    score = excluded.score, accuracy = excluded.accuracy, cm360 = excluded.cm360, data = excluded.data,
    verified = excluded.verified, held = excluded.held, log_path = excluded.log_path
  where not r.verified;
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- A player's best score of a board at or after p_since (all time when null), over verified runs
-- that are not hidden, held ones included; null for none.
create function public.best_score(p_user uuid, p_drill text, p_duration_ms integer, p_since timestamptz) returns double precision
  language sql stable security definer set search_path = ''
  as $$
  select max(r.score) from public.runs r
  where r.user_id = p_user and r.drill = p_drill and r.duration_ms = p_duration_ms and r.verified and not r.hidden
    and (p_since is null or r.at >= p_since)
$$;

-- The all-time #1 score of a board; null when it is empty.
create function public.top_score(p_drill text, p_duration_ms integer) returns double precision
  language sql stable security definer set search_path = ''
  as $$
  select b.score from public.board_ranked(p_drill, p_duration_ms, null) b where b.rank = 1
$$;

-- Stored logs whose run is not its player's best of its board, all time or since p_week_start;
-- bests by (score desc, at asc, id asc) over verified runs that are not hidden, held ones included.
create function public.stale_logs(p_week_start timestamptz, p_limit integer)
  returns table (user_id uuid, run_id uuid, log_path text)
  language sql stable security definer set search_path = ''
  as $$
  with bests as (
    (select distinct on (r.user_id, r.drill, r.duration_ms) r.user_id, r.id
     from public.runs r where r.verified and not r.hidden
     order by r.user_id, r.drill, r.duration_ms, r.score desc, r.at, r.id)
    union
    (select distinct on (r.user_id, r.drill, r.duration_ms) r.user_id, r.id
     from public.runs r where r.verified and not r.hidden and r.at >= p_week_start
     order by r.user_id, r.drill, r.duration_ms, r.score desc, r.at, r.id)
  )
  select r.user_id, r.id, r.log_path from public.runs r
  where r.log_path is not null
    and not exists (select 1 from bests b where b.user_id = r.user_id and b.id = r.id)
  order by r.user_id, r.id
  limit greatest(coalesce(p_limit, 0), 0)
$$;

-- Forgets the logs of the runs listed as [{ user_id, run_id }]; returns how many it cleared.
create function public.clear_log_paths(p_refs jsonb) returns integer
  language sql volatile security definer set search_path = ''
  as $$
  with cleared as (
    update public.runs r set log_path = null
    from jsonb_to_recordset(p_refs) as x (user_id uuid, run_id uuid)
    where r.user_id = x.user_id and r.id = x.run_id and r.log_path is not null
    returning 1
  )
  select count(*)::integer from cleared
$$;

revoke execute on function public.submit_guard(uuid, uuid, uuid), public.submit_finish(uuid, jsonb, jsonb),
  public.server_write_run(uuid, jsonb), public.best_score(uuid, text, integer, timestamptz), public.top_score(text, integer),
  public.stale_logs(timestamptz, integer), public.clear_log_paths(jsonb)
  from public, anon, authenticated;
grant execute on function public.submit_guard(uuid, uuid, uuid), public.submit_finish(uuid, jsonb, jsonb),
  public.server_write_run(uuid, jsonb), public.best_score(uuid, text, integer, timestamptz), public.top_score(text, integer),
  public.stale_logs(timestamptz, integer), public.clear_log_paths(jsonb)
  to service_role;
