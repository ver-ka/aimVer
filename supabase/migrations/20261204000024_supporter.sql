-- aimver supporter: cosmetic status a player holds while their supporter time runs.
--
-- public.supporter_grants is the ledger: one row per grant (a pack bought, or the owner's comp), kept
-- as a record. A player's time is never edited by hand; it is derived from their grants by
-- private.supporter_recompute: walking the recipient's grants that are not revoked by created_at (a
-- tie by id), each starts at the later of the previous grant's end and its own created_at, and adds
-- its days (24 hours each, so a session time zone's daylight saving moves nothing). The end is cached
-- on profiles.supporter_until (null without a live grant) and the total months ever on
-- profiles.supporter_months, so reads stay cheap. src/account/supporter.ts (stackGrants) mirrors the
-- walk and the shared cases (src/account/supporterCases.ts) hold the two equal
-- (supabase/tests/supporter.test.ts). A supporter is a player whose supporter_until is ahead
-- (public.supporter_active), decided in SQL on the reads, never by a client.
--
-- The grants come only from the server (service role): supporter_add, the owner's script for now
-- (payments come later and fill the nullable Stripe columns), and supporter_revoke, which marks a grant
-- revoked with a reason and recomputes; revoking twice changes nothing. Clients have no rights on the
-- ledger and no update grant on the two columns. Account deletion keeps a grant as a record with
-- recipient_id and buyer_id set to null.
--
-- The badge: the existing id `supporter` (on badges_badge_check, profiles_badge_check and badge_list
-- since 000020, held by nobody) is the supporter badge. The recompute grants it through badge_grant
-- once the months reach 1, so a banned recipient gets the time and no badge, and it is kept after the
-- time lapses or a grant is revoked (thanks for past support). Its tier is not stored: it is read from
-- supporter_months.
--
-- Locks: the recompute takes the recipient's profile `for no key update` before it reads the ledger,
-- so two writes on the same player run one after the other and the later one sees the earlier one's
-- grant. `no key update`, not `update`: a grant insert holds a key share on the profile through its
-- foreign key, which `for update` would wait on (and two such inserts would deadlock).
--
-- An app deployed before this migration keeps working on it: it only adds a table, two profile columns
-- with defaults that no read selects yet, and functions under new names.

set lock_timeout = '5s';

-- The ledger -----------------------------------------------------------------------------------------

create table public.supporter_grants (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid references public.profiles (id) on delete set null,
  buyer_id uuid references public.profiles (id) on delete set null,
  pack text not null check (pack in ('1m', '3m', '12m', 'comp')),
  days integer not null check (days between 1 and 3650),
  months integer not null check (months between 0 and 120),
  anonymous boolean not null default false,
  note text check (char_length(note) <= 200),
  stripe_session_id text unique,
  stripe_payment_intent text,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_reason text check (revoked_reason in ('refund', 'dispute', 'undeliverable', 'owner'))
);
-- The recompute walks a recipient's grants; account deletion sets the two ids to null.
create index supporter_grants_recipient on public.supporter_grants (recipient_id, created_at, id);
create index supporter_grants_buyer on public.supporter_grants (buyer_id);

-- Server only: no client rights and no policies.
alter table public.supporter_grants enable row level security;
revoke all on public.supporter_grants from anon, authenticated;

-- The cache. Clients read their own row (as every column of it) and update neither: the update grant
-- on profiles is by column, and these are not on it.
alter table public.profiles
  add column supporter_until timestamptz,
  add column supporter_months integer not null default 0;

-- Internal functions ----------------------------------------------------------------------------------

-- Derives the player's supporter_until and supporter_months from their live grants (the header's
-- walk), and grants the supporter badge once the months reach 1. Nothing for a user without a profile.
create function private.supporter_recompute(p_user uuid) returns void
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  g record;
  ends timestamptz;
  total integer := 0;
begin
  perform 1 from public.profiles p where p.id = p_user for no key update;
  if not found then
    return;
  end if;
  for g in
    select s.created_at, s.days, s.months from public.supporter_grants s
    where s.recipient_id = p_user and s.revoked_at is null
    order by s.created_at, s.id
  loop
    -- greatest skips a null: the first grant starts at its own created_at.
    ends := greatest(ends, g.created_at) + g.days * interval '24 hours';
    total := total + g.months;
  end loop;
  update public.profiles p set supporter_until = ends, supporter_months = total where p.id = p_user;
  if total >= 1 then
    perform public.badge_grant(p_user, 'supporter', null, null, null);
  end if;
end $$;

-- Whether the player is a supporter now; false for a user without a profile.
create function public.supporter_active(p_user uuid) returns boolean
  language sql stable security definer set search_path = ''
  as $$
  select coalesce((select p.supporter_until > now() from public.profiles p where p.id = p_user), false)
$$;

revoke execute on function private.supporter_recompute(uuid), public.supporter_active(uuid)
  from public, anon, authenticated, service_role;

-- The server's writes ---------------------------------------------------------------------------------

-- A grant to p_user: { grant_id, supporter_until, supporter_months } after it. Raises for a user
-- without a profile; the table's checks hold the pack, days, months and note.
create function public.supporter_add(p_user uuid, p_pack text, p_days integer, p_months integer, p_note text)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  gid uuid;
  r record;
begin
  perform 1 from public.profiles p where p.id = p_user for no key update;
  if not found then
    raise exception 'supporter_add: no profile %', p_user using errcode = 'no_data_found';
  end if;
  insert into public.supporter_grants (recipient_id, pack, days, months, note)
  values (p_user, p_pack, p_days, p_months, p_note)
  returning id into gid;
  perform private.supporter_recompute(p_user);
  select p.supporter_until, p.supporter_months into r from public.profiles p where p.id = p_user;
  return jsonb_build_object('grant_id', gid, 'supporter_until', r.supporter_until, 'supporter_months', r.supporter_months);
end $$;

-- Revokes a grant for p_reason and recomputes its recipient: { grant_id, supporter_until,
-- supporter_months } of the recipient after it (null and 0 when the recipient's account is gone). A
-- grant already revoked keeps its first time and reason. Raises for an unknown grant.
create function public.supporter_revoke(p_grant uuid, p_reason text) returns jsonb
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  rid uuid;
  r record;
begin
  select s.recipient_id into rid from public.supporter_grants s where s.id = p_grant;
  if not found then
    raise exception 'supporter_revoke: no grant %', p_grant using errcode = 'no_data_found';
  end if;
  update public.supporter_grants s set revoked_at = now(), revoked_reason = p_reason
  where s.id = p_grant and s.revoked_at is null;
  if found and rid is not null then
    perform private.supporter_recompute(rid);
  end if;
  select p.supporter_until, p.supporter_months into r from public.profiles p where p.id = rid;
  return jsonb_build_object('grant_id', p_grant, 'supporter_until', r.supporter_until,
    'supporter_months', coalesce(r.supporter_months, 0));
end $$;

revoke execute on function public.supporter_add(uuid, text, integer, integer, text), public.supporter_revoke(uuid, text)
  from public, anon, authenticated;
grant execute on function public.supporter_add(uuid, text, integer, integer, text), public.supporter_revoke(uuid, text)
  to service_role;

reset lock_timeout;
