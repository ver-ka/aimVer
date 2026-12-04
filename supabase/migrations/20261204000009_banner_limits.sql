-- aimver accounts: custom banner limits (src/server/banner.ts).
--
-- The server stores what the client re-encoded (a WebP that fits 1500 × 500): 512 KiB at most, so
-- the bucket's file_size_limit comes down to that.
--
-- A rate limit on uploads, claimed by the server before it writes: one every 30 s and 20 a UTC day
-- per player. banner_claim takes the player's slot atomically (one update of their row, which
-- locks it): an upload counts toward the day, a removal does not, and either holds the slot for
-- 30 s, so one player's upload and removal never run at once. A removal neither resets the count
-- nor frees the slot. The columns are the service role's alone, like banned.

update storage.buckets set file_size_limit = 524288 where id = 'banners';

alter table public.profiles
  add column banner_busy_until timestamptz,
  add column banner_day date,
  add column banner_day_count integer not null default 0 check (banner_day_count >= 0);

-- 'ok' when the slot is taken (and, for an upload, counted); 'too_fast' while it is held or the
-- day's 20 uploads are spent, nothing recorded; 'no_profile' for a player with no profile.
create function public.banner_claim(p_user uuid, p_upload boolean) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  today date := (now() at time zone 'utc')::date;
begin
  update public.profiles p
  set banner_busy_until = now() + interval '30 seconds',
      banner_day = case when p_upload then today else p.banner_day end,
      banner_day_count = case
        when not p_upload then p.banner_day_count
        when p.banner_day = today then p.banner_day_count + 1
        else 1 end
  where p.id = p_user
    and (p.banner_busy_until is null or p.banner_busy_until <= now())
    and (not p_upload or p.banner_day is distinct from today or p.banner_day_count < 20);
  if found then
    return 'ok';
  end if;
  return case when exists (select 1 from public.profiles p where p.id = p_user) then 'too_fast' else 'no_profile' end;
end;
$$;

revoke execute on function public.banner_claim(uuid, boolean) from public, anon, authenticated;
grant execute on function public.banner_claim(uuid, boolean) to service_role;
