-- aimver accounts: the ticket mint guard.
--
-- Each ticket is a fresh seed, so unbounded minting would let a player shop for an easy seed, and
-- every request costs the server a lookup and signatures. The server asks mint_guard
-- before it signs: at most 30 tickets a player per board in any rolling hour, and 300 a player in
-- any rolling day. The fake (src/account/fake/server.ts) keeps the same limits
-- (src/account/fake/limits.ts).

-- One row per granted request. The server alone reads and writes it; clients have nothing here
-- (the default privileges of the schema migration already withhold every grant). Rows past 24 hours
-- are pruned by mint_guard.
create table public.ticket_mints (
  user_id uuid not null references auth.users (id) on delete cascade,
  drill text not null,
  duration_ms integer not null,
  count integer not null check (count between 1 and 3),
  at timestamptz not null default now()
);
create index ticket_mints_user on public.ticket_mints (user_id, at desc);
alter table public.ticket_mints enable row level security;
revoke all on public.ticket_mints from anon, authenticated;

-- Whether the player may be given p_count more tickets of a board, under a lock on the player so two
-- requests at once take turns: 'too_fast' when the board's tickets in the last hour or all tickets
-- in the last 24 hours would pass their limit (nothing is recorded); else the grant is recorded: 'ok'.
create function public.mint_guard(p_user uuid, p_drill text, p_duration_ms integer, p_count integer) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mint:' || p_user::text));
  delete from public.ticket_mints m where m.user_id = p_user and m.at <= now() - interval '24 hours';
  if (select coalesce(sum(m.count), 0) from public.ticket_mints m
      where m.user_id = p_user and m.drill = p_drill and m.duration_ms = p_duration_ms and m.at > now() - interval '1 hour') + p_count > 30
     or (select coalesce(sum(m.count), 0) from public.ticket_mints m where m.user_id = p_user) + p_count > 300 then
    return 'too_fast';
  end if;
  insert into public.ticket_mints (user_id, drill, duration_ms, count) values (p_user, p_drill, p_duration_ms, p_count);
  return 'ok';
end $$;

revoke execute on function public.mint_guard(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.mint_guard(uuid, text, integer, integer) to service_role;
