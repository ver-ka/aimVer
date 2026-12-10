-- aimver accounts: banners out, badges opt-in. A banner is gone for good: the functions that chose
-- and rate-limited one, the page's two keys for it, and the seven profiles columns that held it.
-- And a badge shows on a row only when the player picks one (and holds it): badge_shown no longer falls
-- back to the rarest they hold (shownBadge of src/account/badges.ts is the same rule).
--
-- The go-live order (scripts/purge-banners.mts is its steps 1 and 4):
--   1. npm run banners:purge -- --yes, while the old code is still live: it empties the banners bucket
--      and keeps it (the old code's account deletion removes a player's banner files, and that fails
--      on a bucket that is gone). Once the new code is live nothing deletes a banner file any more.
--   2. Merge and deploy.
--   3. This migration. It runs no storage statement (Supabase refuses direct SQL deletes on the
--      storage tables) and does not need the bucket: it runs the same with the bucket there or gone.
--   4. npm run banners:purge -- --yes --delete-bucket (empties it again, then deletes the bucket), then verify.
-- Between 2 and 3 the new code runs over the old database: it reads no banner column and ignores the
-- page's two banner keys, and the old badge_shown shows a player's rarest when they pick none (this
-- migration ends that).
--
-- - badge_shown: the pick while the player holds it, else null. As in 20261204000020_badges.sql: internal,
--   security definer, search_path pinned, no one may call it (board_page and the rest run it as owner).
-- - profile_page: as in 20261204000020_badges.sql, without 'banner' and 'banner_file' and without the
--   banner lateral; its grants are stated again.
-- - banner_shown (20261204000007_banners.sql, 20261204000008_banner_bucket.sql), banners() and
--   banner_claim (20261204000009_banner_limits.sql) are dropped, and ranks_within with them: only
--   banner_shown and banners() called it (the boards read runs_top, which stays, as the boards need it).
-- - profiles loses banner, banner_hidden, banner_ext, banner_at, banner_busy_until, banner_day and
--   banner_day_count. Their checks (profiles_banner_check, profiles_banner_stamp_check, the count's)
--   and the client's update grant on banner go with them.
--
-- It takes brief locks on profiles (the drop of the columns) and replaces functions; a lock it cannot
-- get in 5 s fails the migration (lock_timeout), and nothing is half done: the runner, or the SQL
-- editor's wrapper, supplies the transaction (and the schema_migrations insert), so this file has no
-- begin or commit of its own. Run it again then.

set lock_timeout = '5s';

create or replace function public.badge_shown(p_user uuid, p_choice text) returns text
  language sql stable security definer set search_path = ''
  as $$
  select b.badge
  from public.badges b
  where b.user_id = p_user and b.badge = p_choice
$$;

revoke execute on function public.badge_shown(uuid, text)
  from public, anon, authenticated, service_role;

create or replace function public.profile_page(p_handle text) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object(
    'id', p.id, 'handle', p.handle, 'avatar_url', public.avatar_shown(p.id, p.avatar_url), 'bio', p.bio, 'country', p.country,
    'socials', p.socials,
    'setup', case when p.show_setup then p.setup end,
    'finder', case when p.show_finder then p.finder end,
    'created_at', p.created_at,
    'runs', s.runs, 'played_ms', s.played_ms, 'drills', s.drills,
    'badges', public.badges_of(p.id))
  from public.profiles p
  cross join lateral (
    select count(*) as runs, coalesce(sum(r.played_ms), 0) as played_ms, count(distinct r.drill) as drills
    from public.runs r where r.user_id = p.id
  ) s
  where p.handle = lower(p_handle) and not p.banned
$$;

revoke execute on function public.profile_page(text) from public, anon, authenticated;
grant execute on function public.profile_page(text) to anon, authenticated, service_role;

drop function public.banner_shown(uuid, text, boolean);
drop function public.banners();
drop function public.banner_claim(uuid, boolean);
drop function public.ranks_within(uuid, text, integer, integer);

alter table public.profiles
  drop column banner,
  drop column banner_hidden,
  drop column banner_ext,
  drop column banner_at,
  drop column banner_busy_until,
  drop column banner_day,
  drop column banner_day_count;

reset lock_timeout;
