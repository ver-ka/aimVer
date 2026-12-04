-- aimver accounts: custom profile banners, the player's own image (src/account/bannerUpload.ts).
--
-- The `banners` bucket holds at most one image a player, at `<user id>/banner.<png|jpg|webp>`. It is
-- public: anyone with the path reads it, as a profile's banner is public anyway, and no read goes
-- through a policy. The storage API holds an upload to the bucket's file_size_limit (1 MiB) and
-- allowed_mime_types (PNG, JPEG, WebP: no SVG, no GIF); the client checks the same first, by the
-- file's bytes, and its pixel size too.
--
-- Only the player writes their own banner: the policies below open insert, update and delete to a
-- signed-in player for their own folder and those three names alone. Select is opened the same way
-- (their own three names), because the storage API reads the row back for an upsert and a remove;
-- nobody needs it to read a public object. The server (service_role, which bypasses row-level
-- security) removes a deleted player's banner, and the daily cleanup any banner whose player has no
-- profile.
--
-- profile_page shows a custom banner only while the player's upload exists and banner_hidden (the
-- owner's moderation flag, service role only) is off, and answers where it is (banner_file: its
-- extension and its upload time, for `?v=`), so the client builds the URL from the id and a known
-- extension alone. One lookup on storage's (bucket_id, name) index. The player reads their own upload,
-- hidden or not, through own_banner. The fake (src/account/fake/backend.ts) keeps the same rules.

-- A bucket made before (by hand, or private) gets these settings too.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('banners', 'banners', true, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
  on conflict (id) do update
  set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Each: the bucket, the signed-in player's own folder, and one of the three names in it.
create policy banners_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'banners'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
    and name in ((select auth.uid()::text) || '/banner.png', (select auth.uid()::text) || '/banner.jpg', (select auth.uid()::text) || '/banner.webp'));
create policy banners_update on storage.objects for update to authenticated
  using (
    bucket_id = 'banners'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
    and name in ((select auth.uid()::text) || '/banner.png', (select auth.uid()::text) || '/banner.jpg', (select auth.uid()::text) || '/banner.webp'))
  with check (
    bucket_id = 'banners'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
    and name in ((select auth.uid()::text) || '/banner.png', (select auth.uid()::text) || '/banner.jpg', (select auth.uid()::text) || '/banner.webp'));
create policy banners_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'banners'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
    and name in ((select auth.uid()::text) || '/banner.png', (select auth.uid()::text) || '/banner.jpg', (select auth.uid()::text) || '/banner.webp'));
create policy banners_select on storage.objects for select to authenticated
  using (
    bucket_id = 'banners'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
    and name in ((select auth.uid()::text) || '/banner.png', (select auth.uid()::text) || '/banner.jpg', (select auth.uid()::text) || '/banner.webp'));

-- Internal: the player's banner object, as {ext, v}: its extension and when it was last written (ms
-- since the epoch); null for none. There is one, but between an upload and the removal of the
-- player's other file there may be two: the newest is theirs.
create function public.banner_file(p_user uuid) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object(
    'ext', substring(o.name from '\.(png|jpg|webp)$'),
    'v', floor(extract(epoch from coalesce(o.updated_at, o.created_at)) * 1000)::bigint)
  from storage.objects o
  where o.bucket_id = 'banners'
    and o.name in (p_user::text || '/banner.png', p_user::text || '/banner.jpg', p_user::text || '/banner.webp')
  order by coalesce(o.updated_at, o.created_at) desc, o.name
  limit 1
$$;

-- As in 20261204000007_banners.sql, with custom: shown while the upload exists and is not hidden.
create or replace function public.banner_shown(p_user uuid, p_banner text, p_hidden boolean) returns text
  language sql stable security definer set search_path = ''
  as $$
  select case
    when p_banner is null then null
    when p_banner = 'custom' then case when not p_hidden and public.banner_file(p_user) is not null then 'custom' end
    else (
      select b.id from public.banners() b
      where b.id = p_banner
        and (b.max_rank is null or exists (
          select 1 from public.boards() x
          where (b.drill is null or x.drill = b.drill) and public.ranks_within(p_user, x.drill, x.duration_ms, b.max_rank)))
    )
  end
$$;

revoke execute on function public.banner_file(uuid), public.banner_shown(uuid, text, boolean)
  from public, anon, authenticated, service_role;

-- The signed-in player's own upload, hidden or not ({ext, v}, or null): the account page's preview.
create function public.own_banner() returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select public.banner_file((select auth.uid()))
$$;

revoke execute on function public.own_banner() from public, anon, authenticated;
grant execute on function public.own_banner() to authenticated;

-- As in 20261204000007_banners.sql, with where a custom banner the profile shows is stored.
create or replace function public.profile_page(p_handle text) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object(
    'id', p.id, 'handle', p.handle, 'avatar_url', p.avatar_url, 'bio', p.bio, 'country', p.country,
    'socials', p.socials,
    'setup', case when p.show_setup then p.setup end,
    'finder', case when p.show_finder then p.finder end,
    'banner', b.banner,
    'banner_file', case when b.banner = 'custom' then public.banner_file(p.id) end,
    'created_at', p.created_at,
    'runs', s.runs, 'played_ms', s.played_ms, 'drills', s.drills)
  from public.profiles p
  cross join lateral (select public.banner_shown(p.id, p.banner, p.banner_hidden) as banner) b
  cross join lateral (
    select count(*) as runs, coalesce(sum(r.played_ms), 0) as played_ms, count(distinct r.drill) as drills
    from public.runs r where r.user_id = p.id
  ) s
  where p.handle = lower(p_handle) and not p.banned
$$;

-- create or replace keeps a function's privileges; they are stated again all the same.
revoke execute on function public.profile_page(text) from public, anon, authenticated;
grant execute on function public.profile_page(text) to anon, authenticated, service_role;
