-- aimver accounts: custom profile banners, the player's own image (src/account/bannerUpload.ts).
--
-- The `banners` bucket holds at most one image a player, at `<user id>/banner.<png|jpg|webp>`. It is
-- public: anyone with the path reads it, as a profile's banner is public anyway. Only the server
-- writes it (service_role, which bypasses row-level security), through POST and DELETE /api/banner
-- (src/server/banner.ts): there is no insert, update, delete or select policy on its objects, so a
-- client can do nothing to them. The server holds an upload to PNG, JPEG or WebP by its bytes, 1 MiB
-- and 3000 × 1000 pixels by its header, and stores it under the sniffed type; the bucket's
-- file_size_limit and allowed_mime_types say the same, should anything else write there.
--
-- profiles.banner_ext and banner_at are the server's stamp of the file it last wrote and when: only
-- the service role sets them. profile_page shows a custom banner only while the stamp is set and
-- banner_hidden (the owner's moderation flag) is off, and answers where it is (banner_file: its
-- extension, and its time in ms for `?v=`), so the client builds the URL from the id and a known
-- extension alone. Hiding a banner takes effect on profiles at once; the daily cleanup
-- (src/server/cleanup.ts) then removes the file and the stamp of every hidden or banned player. The
-- fake (src/account/fake) keeps the same rules.

-- A bucket made before (by hand, or private) gets these settings too.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('banners', 'banners', true, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
  on conflict (id) do update
  set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- The stamp: both set or neither. No client grant: 20261204000001_schema.sql grants update on named
-- columns only, so these stay the server's.
alter table public.profiles
  add column banner_ext text,
  add column banner_at timestamptz,
  add constraint profiles_banner_stamp_check check (
    (banner_ext is null) = (banner_at is null) and (banner_ext is null or banner_ext in ('png', 'jpg', 'webp')));

-- As in 20261204000007_banners.sql, with custom shown while the server's stamp is set and the owner
-- has not hidden it, and where it is stored.
create or replace function public.profile_page(p_handle text) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object(
    'id', p.id, 'handle', p.handle, 'avatar_url', p.avatar_url, 'bio', p.bio, 'country', p.country,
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

-- create or replace keeps a function's privileges; they are stated again all the same.
revoke execute on function public.profile_page(text) from public, anon, authenticated;
grant execute on function public.profile_page(text) to anon, authenticated, service_role;
