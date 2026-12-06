-- aimver accounts: an avatar is a copy in aimVer's own storage, never a link to the sign-in provider.
--
-- A provider's picture URL names the player at the provider: a Discord one carries the player's
-- Discord user id. Until now the claim stored the session's provider picture as avatar_url, and the
-- public reads (profile_page, the boards, the season podiums, public_run) answered it to anyone. From
-- here on the browser copies the provider's picture into the avatars bucket through POST /api/avatar
-- (src/account/adoptAvatar.ts), and avatar_url holds the player's own storage file or none:
-- - private.avatar_guard stores a provider-host URL as null, from any role, without an error (so a
--   claim that sends one still succeeds); a storage-shaped URL is still the server's alone to set;
--   an update that keeps the URL passes, as before;
-- - clients lose their update grant on avatar_url: only the server writes it. Their insert grant
--   stays until the final step (the deployed app's claim still names the column);
-- - public.avatar_shown(id, url) is the URL when it is that player's file in the bucket, else null,
--   and profile_page, board_window (which feeds board_ranked, board_page, board_rank, top_score,
--   profile_bests and the season podiums) and public_run answer it in place of avatar_url. A profile
--   claimed before this still holds its provider URL, which its owner alone reads (their own select),
--   so their browser can copy it on their next visit.
-- supabase/pending/avatars_final.sql then clears what is left, tightens the check to the bucket and
-- revokes the insert grant, once the conversion window is over.
--
-- The app deployed before this migration (it stored the provider's picture) keeps working on it:
-- - its claim inserts avatar_url with the provider's picture: the trigger stores none and the insert
--   succeeds;
-- - its DELETE /api/avatar writes the provider's picture back as the service role: stored as none;
-- - it never updates avatar_url from the client (the profile editor writes other columns), so the
--   revoke breaks nothing;
-- - its reads now get the player's own storage URL or null, both of which its mapping takes.
--
-- The fake (src/account/fake) keeps the same rules.

-- As 20261204000013_avatars.sql, with a provider's picture stored as none first. Invoker rights: it
-- reads only the row and the role that writes it.
create or replace function private.avatar_guard() returns trigger
  language plpgsql security invoker set search_path = ''
  as $$
begin
  if tg_op = 'UPDATE' then
    if new.avatar_url is not distinct from old.avatar_url then
      return new;
    end if;
  end if;
  -- The hosts of 20261204000012_avatar_hosts.sql: whoever writes one, none is stored.
  if new.avatar_url ~ '^https://(cdn\.discordapp\.com|lh3\.googleusercontent\.com|pbs\.twimg\.com)/' then
    new.avatar_url := null;
  end if;
  if new.avatar_url ~ '/storage/v1/object/public/avatars/'
    and current_user not in ('service_role', 'postgres', 'supabase_admin') then
    raise exception 'avatar_url' using errcode = '42501';
  end if;
  return new;
end $$;

-- create or replace keeps a function's privileges; they are stated again all the same.
revoke execute on function private.avatar_guard() from public, anon, authenticated;

revoke update (avatar_url) on public.profiles from authenticated;

-- Internal: `p_url` when it is the avatar of `p_user` in the avatars bucket (the storage shape of
-- profiles_avatar_url_check: any project's host, as the database does not know its own, and only the
-- server writes it), else null. As banner_shown is for banners, the one rule every public read takes.
create function public.avatar_shown(p_user uuid, p_url text) returns text
  language sql immutable set search_path = ''
  as $$
  select case
    when p_url ~ ('^https://[a-z0-9]{20}\.supabase\.co/storage/v1/object/public/avatars/' || p_user::text || '/avatar\.(webp|jpg)\?v=[0-9]{1,15}$')
      then p_url
  end
$$;
revoke execute on function public.avatar_shown(uuid, text) from public, anon, authenticated, service_role;

-- As in 20261204000008_banner_bucket.sql, with avatar_shown.
create or replace function public.profile_page(p_handle text) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object(
    'id', p.id, 'handle', p.handle, 'avatar_url', public.avatar_shown(p.id, p.avatar_url), 'bio', p.bio, 'country', p.country,
    'socials', p.socials,
    'setup', case when p.show_setup then p.setup end,
    'finder', case when p.show_finder then p.finder end,
    'banner', b.banner,
    'banner_file', case when b.banner = 'custom'
      then jsonb_build_object('ext', p.banner_ext, 'v', floor(extract(epoch from p.banner_at) * 1000)::bigint) end,
    'created_at', p.created_at,
    'runs', s.runs, 'played_ms', s.played_ms, 'drills', s.drills)
  from public.profiles p
  cross join lateral (
    select case
      when p.banner = 'custom' then case when p.banner_ext is not null and not p.banner_hidden then 'custom' end
      else public.banner_shown(p.id, p.banner, p.banner_hidden)
    end as banner
  ) b
  cross join lateral (
    select count(*) as runs, coalesce(sum(r.played_ms), 0) as played_ms, count(distinct r.drill) as drills
    from public.runs r where r.user_id = p.id
  ) s
  where p.handle = lower(p_handle) and not p.banned
$$;

revoke execute on function public.profile_page(text) from public, anon, authenticated;
grant execute on function public.profile_page(text) to anon, authenticated, service_role;

-- As in 20261204000014_seasons.sql, with avatar_shown.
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
    order by r.user_id, r.score desc, r.at, r.id
  ) b
  join public.profiles p on p.id = b.user_id and not p.banned
  window w as (order by b.score desc, b.at, b.id)
  order by 1
$$;

revoke execute on function public.board_window(text, integer, timestamptz, timestamptz) from public, anon, authenticated, service_role;

-- As in 20261204000010_final_fixes.sql, with avatar_shown.
create or replace function public.public_run(p_user uuid, p_id uuid) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object(
    'handle', p.handle, 'avatar_url', public.avatar_shown(p.id, p.avatar_url), 'country', p.country,
    'data', case when p.show_setup then r.data else r.data - array['mouseName', 'mouseId', 'dpi', 'gameId'] end,
    'log_path', r.log_path)
  from public.runs r join public.profiles p on p.id = r.user_id
  where r.user_id = p_user and r.id = p_id and public.counted(r)
$$;
revoke execute on function public.public_run(uuid, uuid) from public, anon, authenticated;
grant execute on function public.public_run(uuid, uuid) to anon, authenticated, service_role;
