-- aimver accounts: the avatar cleanup finds a banned or hidden player's files by the flag alone.
--
-- Until now the daily cleanup (src/server/cleanup.ts, cleanupAvatars) took the players to clean from
-- avatar_url: a banned or hidden player was cleaned only when their URL matched a LIKE on the bucket's
-- path. A URL whose raw string did not match, but whose parsed path is the bucket's (`..`, `%2e%2e`, `\`
-- or a tab, written by a raw PATCH before 20261204000015_avatars_own.sql), kept a banned player's file:
-- the stage that removes hidden files skipped them, and the sweep, which parsed the URL, read it as
-- naming the file. public.hidden_avatar_owners lists the banned or hidden players who have a file in the
-- avatars bucket, read from storage.objects by the two names a player's avatar may have, whatever
-- avatar_url holds. The server then removes both files and clears avatar_url. The sweep now takes a
-- path only from an exact match of the raw URL (storageAvatarPath, src/account/avatarUpload.ts).
--
-- The running app (deployed before this migration) never calls it: this adds one function and changes
-- nothing else, so that app keeps working on it. The new server calls it as the service role.
--
-- The fake (src/account/fake/server.ts, hiddenAvatars) keeps the same rule.

-- Definer rights: storage.objects is closed to the API roles by row-level security, and the owner
-- (postgres) reads it.
create function public.hidden_avatar_owners(p_limit integer) returns setof uuid
  language sql stable security definer set search_path = ''
  as $$
  select p.id from public.profiles p
  where (p.banned or p.avatar_hidden)
    and exists (
      select 1 from storage.objects o
      where o.bucket_id = 'avatars' and o.name in (p.id || '/avatar.webp', p.id || '/avatar.jpg'))
  order by p.id
  limit p_limit
$$;
revoke execute on function public.hidden_avatar_owners(integer) from public, anon, authenticated;
grant execute on function public.hidden_avatar_owners(integer) to service_role;
