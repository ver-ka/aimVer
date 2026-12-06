-- aimver accounts: a new account starts with a small allowance that grows to today's caps.
--
-- Until now every account could write the full per-account quota (20000 runs, 16 MiB of summaries,
-- 1000 docs, 4 MiB of docs) the day it was made, so about 20 throwaway accounts could fill the 400 MiB
-- capacity guard and pause cloud sync for everyone. profiles.quota_from is the date an account's
-- allowance counts from; client_allowance(from, now) is the table of what it may hold after whole days
-- (each value is min(cap, start + per day x days)):
--
--            day 0     per day      cap, reached on
--   runs     5000      +1000        20000, day 15
--   bytes    3 MiB     +1 MiB       16 MiB, day 13
--   docs     250       +50          1000, day 15
--   doc B    2 MiB     +256 KiB     4 MiB, day 8
--
-- runs_quota and docs_quota compare against it instead of the fixed numbers. The triggers, the
-- capacity guard and the per-player advisory locks stay, and a write the server verifies (a
-- security-definer function, so current_user is postgres) is still not held to it. Existing profiles
-- get quota_from = 2026-01-01, so they keep the full caps; new rows get now(). No client can write
-- quota_from (no grant names it): the owner sets it back to grant the full caps, or forward to shrink.
--
-- The running app (deployed before this migration) already handles 'quota' (it holds that kind of job
-- for a day and sends it again), existing players see no change, and the column is added with a
-- constant default (no table rewrite) and only then switched to now().
--
-- public.client_footprints lists the largest client footprints for the owner (npm run footprints).
--
-- The fake (src/account/fake/limits.ts, clientAllowance) keeps the same table.

alter table public.profiles add column quota_from timestamptz not null default '2026-01-01T00:00:00Z';
alter table public.profiles alter column quota_from set default now();

-- Internal: what an account counted from p_from may hold at p_now. A p_from in the future is day 0.
create function public.client_allowance(p_from timestamptz, p_now timestamptz)
  returns table (runs integer, run_bytes bigint, docs integer, doc_bytes bigint)
  language sql immutable set search_path = ''
  as $$
  select least(20000, 5000 + 1000 * d)::integer,
         least(16777216, 3145728 + 1048576 * d::bigint),
         least(1000, 250 + 50 * d)::integer,
         least(4194304, 2097152 + 262144 * d::bigint)
  from (select greatest(0, floor(extract(epoch from p_now - p_from) / 86400))::bigint as d) t
$$;
revoke execute on function public.client_allowance(timestamptz, timestamptz) from public, anon, authenticated, service_role;

-- As in 20261204000011_capacity.sql, with the player's allowance in place of the fixed numbers (the
-- day-0 values for a player without a profile).
create or replace function public.runs_quota() returns trigger
  language plpgsql security definer set search_path = ''
  as $$
declare
  u uuid;
begin
  if exists (select 1 from new_rows) and public.capacity_full() then
    raise exception 'capacity';
  end if;
  for u in select distinct n.user_id from new_rows n order by n.user_id loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('runs_quota:' || u::text));
    if (select count(*) > a.runs or coalesce(sum(r.data_bytes), 0) > a.run_bytes
        from public.runs r,
             public.client_allowance(coalesce((select p.quota_from from public.profiles p where p.id = u), now()), now()) a
        where r.user_id = u
        group by a.runs, a.run_bytes) then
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
    raise exception 'capacity';
  end if;
  for u in select distinct n.user_id from new_rows n order by n.user_id loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('docs_quota:' || u::text));
    if (select count(*) > a.docs or coalesce(sum(d.data_bytes), 0) > a.doc_bytes
        from public.docs d,
             public.client_allowance(coalesce((select p.quota_from from public.profiles p where p.id = u), now()), now()) a
        where d.user_id = u
        group by a.docs, a.doc_bytes) then
      raise exception 'quota';
    end if;
  end loop;
  return null;
end $$;
revoke execute on function public.runs_quota(), public.docs_quota() from public, anon, authenticated;

-- The largest client footprints, for the service role: what each player holds, biggest first.
create function public.client_footprints(p_limit integer)
  returns table (user_id uuid, handle text, created_at timestamptz, quota_from timestamptz, banned boolean,
                 runs bigint, unverified bigint, run_bytes bigint, docs bigint, doc_bytes bigint)
  language sql stable security definer set search_path = ''
  as $$
  select p.id, p.handle, p.created_at, p.quota_from, p.banned,
         coalesce(r.runs, 0), coalesce(r.unverified, 0), coalesce(r.bytes, 0),
         coalesce(d.docs, 0), coalesce(d.bytes, 0)
  from public.profiles p
  left join (select x.user_id, count(*) as runs, count(*) filter (where not x.verified) as unverified,
                    sum(x.data_bytes)::bigint as bytes
             from public.runs x group by x.user_id) r on r.user_id = p.id
  left join (select y.user_id, count(*) as docs, sum(y.data_bytes)::bigint as bytes
             from public.docs y group by y.user_id) d on d.user_id = p.id
  order by coalesce(r.bytes, 0) + coalesce(d.bytes, 0) desc, p.id
  limit p_limit
$$;
revoke execute on function public.client_footprints(integer) from public, anon, authenticated;
grant execute on function public.client_footprints(integer) to service_role;
