-- aimver accounts: the whole-database guard (20261204000010_final_fixes.sql) as a pause, not a stop.
--
-- A full database raises 'capacity', not 'quota': 'quota' is one player's own budget, which the app
-- holds for a day, while 'capacity' is everyone's, and the app waits and sends again later, setting
-- no flag and dropping no job. The answer of pg_database_size is cached for 60 s in
-- public.capacity (one row), so an insert reads one row instead of measuring the database; the
-- first write after the 60 s measures again and stores the answer. Clients have nothing on the table.
--
-- Every function here has definer rights and search_path ''; it revokes execute from public, anon
-- and authenticated by name (the internal one from service_role too).

create table public.capacity (
  id integer primary key default 1 check (id = 1),
  full_now boolean not null default false,
  checked_at timestamptz not null default '-infinity'
);
insert into public.capacity (id) values (1);
alter table public.capacity enable row level security;
revoke all on public.capacity from anon, authenticated;

-- Internal: whether the database is past 400 MiB, as measured at most 60 s ago.
create or replace function public.capacity_full() returns boolean
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  c public.capacity;
begin
  select * into c from public.capacity where id = 1;
  if c.id is not null and c.checked_at > now() - interval '60 seconds' then
    return c.full_now;
  end if;
  c.full_now := pg_catalog.pg_database_size(pg_catalog.current_database()) > 400 * 1024 * 1024;
  insert into public.capacity (id, full_now, checked_at) values (1, c.full_now, now())
    on conflict (id) do update set full_now = excluded.full_now, checked_at = excluded.checked_at;
  return c.full_now;
end $$;
revoke execute on function public.capacity_full() from public, anon, authenticated, service_role;

-- As in 20261204000010_final_fixes.sql, the guard raising 'capacity'.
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
    raise exception 'capacity';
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
revoke execute on function public.runs_quota(), public.docs_quota() from public, anon, authenticated;
