-- aimver accounts: the avatar hosts follow the sign-in providers (Discord, Google, X): X's
-- pbs.twimg.com replaces GitHub's avatars.githubusercontent.com. AVATAR_HOSTS of src/account/profile.ts;
-- the "/" right after the host refuses a port or credentials.

update public.profiles set avatar_url = null where avatar_url ~ '^https://avatars\.githubusercontent\.com/';

alter table public.profiles drop constraint profiles_avatar_url_check;
alter table public.profiles add constraint profiles_avatar_url_check
  check (avatar_url is null or avatar_url ~ '^https://(cdn\.discordapp\.com|lh3\.googleusercontent\.com|pbs\.twimg\.com)/');
