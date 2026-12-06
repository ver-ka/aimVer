-- aimver accounts: a ban outlives the account's deletion.
--
-- Until now a banned player could delete their account, sign in again with the same Discord, Google or
-- X account, and come back unbanned under the same handle: the deletion took the profile, and the
-- banned flag with it. Now:
-- - public.banned_identities keeps a one-way hash of each sign-in identity of a banned player:
--   sha256 of `provider:provider_id` (as auth.identities holds them) in UTF-8. The hash is not keyed:
--   the table is the server's alone, and a key would need a secret in the database;
-- - public.keep_ban(user), which the server calls before it deletes a user (src/server/account.ts),
--   keeps those hashes when the player's profile is banned, and nothing otherwise;
-- - the trigger profiles_ban_returning sets banned on a new profile whose user has a kept identity,
--   whoever inserts it, so a new account with the same sign-in starts banned.
-- The trigger reads the user's identities when their profile is claimed: an account whose identities
-- were never kept (another provider, or another account there) starts unbanned, and so does one that
-- links a kept identity only after its claim.
--
-- Lifting a ban for good (owner SQL): set the player's banned = false, then delete their hashes:
--   delete from public.banned_identities
--   where hash in (
--     select sha256(convert_to(provider || ':' || provider_id, 'UTF8'))
--     from auth.identities
--     where user_id = '<id>'
--   );
--
-- The running app (deployed before this migration) keeps working on it: its claim (a plain insert of
-- id, handle and avatar_url) passes the trigger, which only ever sets banned for a kept identity, and
-- its deletion does not call keep_ban, so it keeps no hash, as today.
--
-- The fake (src/account/fake/server.ts keepBan, and the claim in src/account/fake/backend.ts) keeps
-- the same rule over the identity keys, unhashed.

create table public.banned_identities (
  hash bytea primary key,
  at timestamptz not null default now()
);
alter table public.banned_identities enable row level security;
revoke all on public.banned_identities from anon, authenticated;

-- For the service role: how many hashes it added (0 for a player who is not banned, has no profile, or
-- whose hashes are all kept already). Definer rights: auth.identities is not the API roles' to read,
-- and the owner (postgres) reads it.
create function public.keep_ban(p_user uuid) returns integer
  language sql volatile security definer set search_path = ''
  as $$
  with added as (
    insert into public.banned_identities (hash)
    select distinct sha256(convert_to(i.provider || ':' || i.provider_id, 'UTF8'))
    from auth.identities i
    where i.user_id = p_user
      and exists (select 1 from public.profiles p where p.id = p_user and p.banned)
    on conflict (hash) do nothing
    returning 1
  )
  select count(*)::integer from added
$$;
revoke execute on function public.keep_ban(uuid) from public, anon, authenticated;
grant execute on function public.keep_ban(uuid) to service_role;

-- Definer rights: the client that claims reads neither auth.identities nor banned_identities.
create function private.ban_returning() returns trigger
  language plpgsql security definer set search_path = ''
  as $$
begin
  if exists (
    select 1
    from auth.identities i
    join public.banned_identities b on b.hash = sha256(convert_to(i.provider || ':' || i.provider_id, 'UTF8'))
    where i.user_id = new.id
  ) then
    new.banned := true;
  end if;
  return new;
end $$;
create trigger profiles_ban_returning before insert on public.profiles
  for each row execute function private.ban_returning();
revoke execute on function private.ban_returning() from public, anon, authenticated;
