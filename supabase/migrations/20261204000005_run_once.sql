-- aimver accounts: a run is submitted under one ticket only.
--
-- A run id already submitted under another ticket is refused like a reused ticket ('ticket_used',
-- the attempt recorded in ticket_reuses so it counts toward the rate limits). Otherwise a second
-- ticket could carry another log under a verified run's id: the server would store that log at the
-- run's path while leaving the verified summary alone, and the two would no longer agree. The fake
-- (src/account/fake/server.ts) keeps the same rule.

create index submissions_run on public.submissions (user_id, run_id);

-- As in 20261204000002_functions.sql, with the run check beside the ticket's:
-- - the ticket already recorded for this player and run (a retry): 'done' once its outcome is set;
--   while it is pending, 'ok' (the claim renewed) when the last claim is 60 seconds old or more,
--   else 'pending';
-- - the player's submissions and recorded ticket reuses: one in the last 2 seconds gives
--   'too_fast', 1000 or more in the last 24 hours 'daily_cap';
-- - the ticket recorded for anything else, or the run recorded under another ticket:
--   'ticket_used', and the attempt is recorded;
-- - else the pending row is recorded: 'ok'.
create or replace function public.submit_guard(p_user uuid, p_ticket uuid, p_run uuid) returns text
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
  if s.ticket_id is not null
     or exists (select 1 from public.submissions x where x.user_id = p_user and x.run_id = p_run and x.ticket_id <> p_ticket) then
    insert into public.ticket_reuses (user_id) values (p_user);
    return 'ticket_used';
  end if;
  insert into public.submissions (ticket_id, user_id, run_id) values (p_ticket, p_user, p_run);
  return 'ok';
end $$;

revoke execute on function public.submit_guard(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.submit_guard(uuid, uuid, uuid) to service_role;
