-- aimver accounts: raise the ticket mint limits.
--
-- Owner, 2026-12-08: the limit must not get in players' way. Every start and restart consumes a
-- ticket, so 30 a board an hour (300 a day) left about half of live runs without one and unranked.
-- The limits are now 1000 a player per board in any rolling hour and 5000 in any rolling day; they
-- remain a guard against runaway minting, not a pace for play. The fake (src/account/fake/limits.ts)
-- keeps the same numbers.

-- Whether the player may be given p_count more tickets of a board, under a lock on the player so two
-- requests at once take turns: 'too_fast' when the board's tickets in the last hour (1000) or all tickets
-- in the last 24 hours (5000) would pass their limit (nothing is recorded); else the grant is recorded: 'ok'.
create or replace function public.mint_guard(p_user uuid, p_drill text, p_duration_ms integer, p_count integer) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mint:' || p_user::text));
  delete from public.ticket_mints m where m.user_id = p_user and m.at <= now() - interval '24 hours';
  if (select coalesce(sum(m.count), 0) from public.ticket_mints m
      where m.user_id = p_user and m.drill = p_drill and m.duration_ms = p_duration_ms and m.at > now() - interval '1 hour') + p_count > 1000
     or (select coalesce(sum(m.count), 0) from public.ticket_mints m where m.user_id = p_user) + p_count > 5000 then
    return 'too_fast';
  end if;
  insert into public.ticket_mints (user_id, drill, duration_ms, count) values (p_user, p_drill, p_duration_ms, p_count);
  return 'ok';
end $$;

revoke execute on function public.mint_guard(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.mint_guard(uuid, text, integer, integer) to service_role;
