-- aimver accounts: custom avatars, the player's own picture (src/account/avatarUpload.ts).
--
-- The `avatars` bucket holds at most one image a player, at `<user id>/avatar.<webp|jpg>`: 256 × 256
-- pixels, 64 KiB at most, WebP or JPEG. It is public: anyone with the path reads it, as an avatar is
-- public anyway. Only the server writes it (service_role, which bypasses row-level security), through
-- POST and DELETE /api/avatar (src/server/avatar.ts): there is no insert, update, delete or select
-- policy on its objects, so a client can do nothing to them. The server holds an upload to WebP or
-- JPEG by its bytes and to the size by its header; the bucket's file_size_limit and
-- allowed_mime_types say the same, should anything else write there.
--
-- Once a file is written, the server sets profiles.avatar_url to its public URL, with `?v=<upload ms>`
-- so a cached copy is replaced. The read functions (profile_page, the boards, public_run, the
-- session's own profile) already answer avatar_url as stored, so none of them changes: a storage
-- avatar is a URL like a provider's, with no stamp to resolve as banners have.
--
-- A client keeps its update grant on avatar_url (it sets or clears its provider picture), so two
-- rules guard a storage URL:
-- - profiles_avatar_url_check accepts one only on a Supabase project's host, in this bucket, under
--   the row's own id, with a known extension and a version: no player names another's file;
-- - the trigger profiles_avatar_guard refuses any insert or update that sets a storage-shaped URL
--   unless the role is the server's (service_role, or postgres and supabase_admin for maintenance).
--   The check cannot tell roles apart, and without the trigger a client could point its avatar at a
--   file the server never wrote (no magic-byte check, no moderation), or at another project's
--   storage. A row that keeps its URL (an update of other columns, or of avatar_url to itself) passes.
--
-- profiles.avatar_hidden is the owner's moderation flag (npm run avatar:hide), like banner_hidden: the
-- service role alone sets it, together with avatar_url null, and a hidden profile holds no storage
-- URL (profiles_avatar_hidden_check), so no read shows a hidden picture. The server refuses an upload
-- while it is set; the daily cleanup (src/server/cleanup.ts) removes the files of hidden and banned
-- players and files no profile names.
--
-- A rate limit on uploads and removals, as 20261204000009_banner_limits.sql has for banners:
-- avatar_claim takes the player's slot for 30 s, and an upload counts toward 20 a UTC day. The
-- avatar_* columns are the service role's alone: 20261204000001_schema.sql grants clients update on
-- named columns only. The fake (src/account/fake) keeps the same rules.

-- A bucket made before (by hand, or private) gets these settings too.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('avatars', 'avatars', true, 65536, array['image/webp', 'image/jpeg'])
  on conflict (id) do update
  set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

alter table public.profiles
  add column avatar_hidden boolean not null default false,
  add column avatar_busy_until timestamptz,
  add column avatar_day date,
  add column avatar_day_count integer not null default 0 check (avatar_day_count >= 0);

-- As in 20261204000012_avatar_hosts.sql, plus this row's file in the bucket: `?v=` up to 15 digits
-- (ms since the epoch); the project's host is 20 lowercase alphanumerics.
alter table public.profiles drop constraint profiles_avatar_url_check;
alter table public.profiles add constraint profiles_avatar_url_check
  check (avatar_url is null
    or avatar_url ~ '^https://(cdn\.discordapp\.com|lh3\.googleusercontent\.com|pbs\.twimg\.com)/'
    or avatar_url ~ ('^https://[a-z0-9]{20}\.supabase\.co/storage/v1/object/public/avatars/' || id::text || '/avatar\.(webp|jpg)\?v=[0-9]{1,15}$'));

alter table public.profiles add constraint profiles_avatar_hidden_check
  check (not avatar_hidden or avatar_url is null or avatar_url !~ '/storage/v1/object/public/avatars/');

-- The guard (see the header). Invoker rights: it reads only the row and the role that writes it.
create function private.avatar_guard() returns trigger
  language plpgsql security invoker set search_path = ''
  as $$
begin
  if tg_op = 'UPDATE' then
    if new.avatar_url is not distinct from old.avatar_url then
      return new;
    end if;
  end if;
  if new.avatar_url ~ '/storage/v1/object/public/avatars/'
    and current_user not in ('service_role', 'postgres', 'supabase_admin') then
    raise exception 'avatar_url' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger profiles_avatar_guard before insert or update of avatar_url on public.profiles
  for each row execute function private.avatar_guard();

-- Trigger functions are not for calling; a trigger fires without its caller's execute right.
revoke execute on function private.avatar_guard() from public, anon, authenticated;

-- As banner_claim of 20261204000009_banner_limits.sql, on the avatar's slot and count: 'ok' when the
-- slot is taken (and, for an upload, counted); 'too_fast' while it is held or the day's 20 uploads
-- are spent, nothing recorded; 'no_profile' for a player with no profile.
create function public.avatar_claim(p_user uuid, p_upload boolean) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  today date := (now() at time zone 'utc')::date;
begin
  update public.profiles p
  set avatar_busy_until = now() + interval '30 seconds',
      avatar_day = case when p_upload then today else p.avatar_day end,
      avatar_day_count = case
        when not p_upload then p.avatar_day_count
        when p.avatar_day = today then p.avatar_day_count + 1
        else 1 end
  where p.id = p_user
    and (p.avatar_busy_until is null or p.avatar_busy_until <= now())
    and (not p_upload or p.avatar_day is distinct from today or p.avatar_day_count < 20);
  if found then
    return 'ok';
  end if;
  return case when exists (select 1 from public.profiles p where p.id = p_user) then 'too_fast' else 'no_profile' end;
end;
$$;

revoke execute on function public.avatar_claim(uuid, boolean) from public, anon, authenticated;
grant execute on function public.avatar_claim(uuid, boolean) to service_role;
