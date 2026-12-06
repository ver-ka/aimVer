-- aimver accounts: the last step of 20261204000015_avatars_own.sql, once the conversion window is over.
--
-- NOT A MIGRATION YET. It lives outside supabase/migrations so that a `supabase db push` cannot apply
-- it early. It becomes the next free migration at least 14 days after the deploy of 000015, so a
-- player who comes back weekly has had their browser copy their provider's picture into the avatars
-- bucket. Only the controller moves it, with the owner's go. When moving it, the controller also points
-- the final-step test of supabase/tests/avatars.test.ts (which reads this file by its path) at the new
-- migration, using openDb's `before` or `through`.
--
-- What it does:
-- 1. every avatar_url that is not the player's own file in the bucket (a provider's picture never
--    copied: the player did not visit, or their browser could not fetch it) becomes null;
-- 2. profiles_avatar_url_check takes the row's own file in the bucket and nothing else (no provider
--    host);
-- 3. clients lose their insert grant on avatar_url, as they lost the update grant in 000015: the app's
--    claim has inserted (id, handle) alone since then.
--
-- An app deployed before 000015 still names avatar_url in its claim: a tab open since before that
-- deploy fails one claim, then works after a reload.

update public.profiles set avatar_url = null where avatar_url is not null and public.avatar_shown(id, avatar_url) is null;

alter table public.profiles drop constraint profiles_avatar_url_check;
alter table public.profiles add constraint profiles_avatar_url_check
  check (avatar_url is null
    or avatar_url ~ ('^https://[a-z0-9]{20}\.supabase\.co/storage/v1/object/public/avatars/' || id::text || '/avatar\.(webp|jpg)\?v=[0-9]{1,15}$'));

revoke insert (avatar_url) on public.profiles from authenticated;
