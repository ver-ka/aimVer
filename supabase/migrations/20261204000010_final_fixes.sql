-- aimver accounts: the final review's fixes before going live.
--
-- 1. A whole-database guard: once the database passes 400 MiB (the free tier holds 500), clients
--    write no more runs or docs ('quota', which the app already maps and does not retry). Server
--    writes (a verified run) still land, bounded by the ticket rate limits, and a client may still
--    delete its docs, which makes room.
-- 2. A client writes runs and docs only once it has a profile (a handle): sync starts after the
--    handle is claimed, so nothing lands for a user who never claimed one. The fake keeps the same rule.
-- 3. prune_submissions: the server's daily cleanup forgets submissions after 7 days, and those with a
--    detail (a mismatch's two number sets and user agent, or a judge's error) after 30.
-- 4. runs_board goes: runs_top (20261204000007_banners.sql) leads with the same columns.
-- 5. public_run leaves the player's setup out of the stored summary (mouseName, mouseId, dpi,
--    gameId) unless they show it (show_setup), as profile_page does for the setup card; and it
--    answers the player's avatar and country with the run, so the run page needs no second read.
-- 6. A bio holds no control characters (the app stores cleanBio's text; a row written before is
--    repaired here first).
-- 7. The service role's table rights are stated, not left to the project's defaults.
-- 8. profile_series answers each score with its time (the profile's graph runs along dates).
--
-- A correction to 20261204000006_held_bests.sql's header, which this file cannot edit: a held run's
-- log is kept (stale_logs never lists it), but neither its owner nor anyone else can open it while
-- it is held. The logs bucket's read policy (private.log_readable) opens only a counted run's log,
-- and a held run is not counted. It is kept for the look that may clear the run.
--
-- Every function here has definer rights and search_path ''; it revokes execute from public, anon
-- and authenticated by name, then grants it to whom it means to (supabase/tests/schema.test.ts and
-- functions.test.ts hold the allow-lists).

-- 1. Internal: whether the database is past the size clients may still write to.
create function public.capacity_full() returns boolean
  language sql stable security definer set search_path = ''
  as $$
  select pg_catalog.pg_database_size(pg_catalog.current_database()) > 400 * 1024 * 1024
$$;
revoke execute on function public.capacity_full() from public, anon, authenticated, service_role;

-- As in 20261204000001_schema.sql, with the guard first: only a statement that wrote rows is refused.
create or replace function public.runs_quota() returns trigger
  language plpgsql security definer set search_path = ''
  as $$
declare
  u uuid;
begin
  if exists (select 1 from new_rows) and public.capacity_full() then
    raise exception 'quota';
  end if;
  for u in select distinct n.user_id from new_rows n order by n.user_id loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('runs_quota:' || u::text));
    if (select count(*) > 20000 or coalesce(sum(r.data_bytes), 0) > 16777216
        from public.runs r where r.user_id = u) then
      raise exception 'quota';
    end if;
  end loop;
  return null;
end $$;

create or replace function public.docs_quota() returns trigger
  language plpgsql security definer set search_path = ''
  as $$
declare
  u uuid;
begin
  if exists (select 1 from new_rows) and public.capacity_full() then
    raise exception 'quota';
  end if;
  for u in select distinct n.user_id from new_rows n order by n.user_id loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('docs_quota:' || u::text));
    if (select count(*) > 1000 or coalesce(sum(d.data_bytes), 0) > 4194304
        from public.docs d where d.user_id = u) then
      raise exception 'quota';
    end if;
  end loop;
  return null;
end $$;

-- create or replace keeps a function's privileges; they are stated again all the same.
revoke execute on function public.runs_quota(), public.docs_quota() from public, anon, authenticated;

-- 2. Runs and docs only for a player with a profile (read under the player's own select policy).
drop policy runs_insert on public.runs;
create policy runs_insert on public.runs for insert to authenticated
  with check (user_id = (select auth.uid()) and not verified and not held and not hidden and log_path is null
    and exists (select 1 from public.profiles p where p.id = (select auth.uid())));
drop policy docs_insert on public.docs;
create policy docs_insert on public.docs for insert to authenticated
  with check (user_id = (select auth.uid())
    and exists (select 1 from public.profiles p where p.id = (select auth.uid())));

-- 3. Forgets up to p_limit submissions past their keep (7 days; 30 with a detail); how many it
-- deleted. A ticket lives 2 hours, so a submission this old is never pending or retried.
create index submissions_at on public.submissions (at);

create function public.prune_submissions(p_limit integer) returns integer
  language sql volatile security definer set search_path = ''
  as $$
  with gone as (
    delete from public.submissions s
    where s.ticket_id in (
      select x.ticket_id from public.submissions x
      where x.at < now() - interval '168 hours' and (x.detail is null or x.at < now() - interval '720 hours')
      order by x.at
      limit greatest(coalesce(p_limit, 0), 0)
    )
    returning 1
  )
  select count(*)::integer from gone
$$;
revoke execute on function public.prune_submissions(integer) from public, anon, authenticated;
grant execute on function public.prune_submissions(integer) to service_role;

-- 4.
drop index if exists public.runs_board;

-- 5. A counted run: its player's handle, avatar and country, the stored summary (its setup only when
-- the player shows it) and its log's path; else null.
create or replace function public.public_run(p_user uuid, p_id uuid) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object(
    'handle', p.handle, 'avatar_url', p.avatar_url, 'country', p.country,
    'data', case when p.show_setup then r.data else r.data - array['mouseName', 'mouseId', 'dpi', 'gameId'] end,
    'log_path', r.log_path)
  from public.runs r join public.profiles p on p.id = r.user_id
  where r.user_id = p_user and r.id = p_id and public.counted(r)
$$;
revoke execute on function public.public_run(uuid, uuid) from public, anon, authenticated;
grant execute on function public.public_run(uuid, uuid) to anon, authenticated, service_role;

-- 6. Each run of control characters (line breaks among them) as one space, trimmed, as cleanBio does.
update public.profiles set bio = btrim(regexp_replace(bio, '[[:cntrl:]]+', ' ', 'g')) where bio ~ '[[:cntrl:]]';
alter table public.profiles add constraint profiles_bio_plain check (bio !~ '[[:cntrl:]]');

-- 7. The server (service role) reads and writes every table of public; row-level security does not
-- bind it (bypassrls). Tables made later get the same from the default privileges.
grant select, insert, update, delete on all tables in schema public to service_role;
alter default privileges for role postgres in schema public grant select, insert, update, delete on tables to service_role;

-- 8. profile_series answers each score with its time, so the profile's progress graph runs along
-- dates. Its answer's shape changes, so it is made again (and its grants stated again).
drop function public.profile_series(uuid, text, integer);
create function public.profile_series(p_user uuid, p_drill text, p_duration_ms integer)
  returns table (score double precision, at timestamptz)
  language sql stable security definer set search_path = ''
  as $$
  select s.score, s.at from (
    select r.score, r.at, r.id from public.runs r
    where r.user_id = p_user and r.drill = p_drill and r.duration_ms = p_duration_ms and public.counted(r)
    order by r.at desc, r.id desc
    limit 200
  ) s
  order by s.at, s.id
$$;
revoke execute on function public.profile_series(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.profile_series(uuid, text, integer) to anon, authenticated, service_role;
