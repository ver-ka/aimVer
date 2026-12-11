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
-- supporter_months (1, 6 and 24 months and up; at least the first, so a badge kept after revokes took
-- the months under 1 shows as the first): badges_of's supporter entry carries it as 'tier', and a
-- board row whose shown badge is supporter as badge_tier.
--
-- Locks: the recompute takes the recipient's profile `for no key update` before it reads the ledger,
-- so two writes on the same player run one after the other and the later one sees the earlier one's
-- grant. `no key update`, not `update`: a grant insert holds a key share on the profile through its
-- foreign key, which `for update` would wait on (and two such inserts would deadlock).
--
-- The name colour (profiles.name_colour) and the public reads: profile_page gains 'supporter',
-- 'supporter_tier' and 'name_colour', board_page and board_rank a 14th column name_colour and a 15th
-- badge_tier, daily_page a 13th column name_colour, daily_me's row and room_state's members a
-- 'name_colour' key; each shows the colour only while the player is a supporter (see the sections
-- below). badges_of's supporter entry gains the key 'tier'.
--
-- The custom banner (the strip across the top of /u/<handle>) comes back for supporters alone: the
-- banners bucket, the server's stamp, the owner's flag, banner_claim and profile_page's 'banner' key,
-- shown only while the player is supporter_active (see its section at the end).
--
-- An app deployed before this migration keeps working on it: it adds a table, profile columns with
-- defaults (or null), functions under new names, keys on profile_page, its supporter badge entry,
-- daily_me's row and room_state's members, and last columns on board_page, board_rank and daily_page,
-- which an app that reads by name ignores. The banners bucket it inserts is written only by the new
-- server.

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

-- The name colour and the public reads ------------------------------------------------------------

-- A supporter's name colour: one of the 12 presets of src/account/nameColours.ts (each has a dark and
-- a light value there; the database holds the id), or null for the normal colour. The player sets it
-- like the badge pick, through the column grant and profiles_update, supporter or not: the reads show
-- it only while public.supporter_active, so a lapsed supporter keeps the choice and it comes back with
-- a new grant, and a non-supporter's stored pick is never shown.
alter table public.profiles
  add column name_colour text
    check (name_colour in ('rose', 'coral', 'peach', 'amber', 'gold', 'lime', 'mint', 'teal', 'sky', 'ice', 'violet', 'lilac'));
grant update (name_colour) on public.profiles to authenticated;

-- The custom banner -----------------------------------------------------------------------------------

-- A supporter's own image across the top of their profile (src/account/bannerUpload.ts), the removed
-- pipeline of 20261204000007..9 brought back for the custom upload alone (no built-in banners, no
-- choice column). The `banners` bucket holds one image a player, at `<user id>/banner.<webp|jpg>`
-- (banner_ext names which; the server removes the other after an upload).
-- It is public: anyone with the path reads it, as a profile's banner is public anyway. Only the server
-- writes it (service_role, which bypasses row-level security), through POST and DELETE /api/banner
-- (src/server/banner.ts): there is no policy on its objects, so a client can do nothing to them. The
-- server holds an upload to a still WebP or JPEG of at most 512 KiB and 1500 x 500 pixels (the
-- client re-encodes to a WebP, or a JPEG in a browser that writes no WebP), stored as the type its
-- bytes are; the bucket's file_size_limit and allowed_mime_types say the same, should anything else
-- write there. A bucket left from 20261204000008 (the purge keeps or deletes it) gets
-- these settings too; nothing of storage is deleted here.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('banners', 'banners', true, 524288, array['image/webp', 'image/jpeg'])
  on conflict (id) do update
  set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- banner_at: the server's stamp of the file it last wrote (null for none), which profile_page reads;
-- banner_ext: that file's format, set with the stamp and cleared with it.
-- banner_hidden: the owner's moderation flag (scripts/banner.mts), like avatar_hidden. The rate limit's
-- columns as in 20261204000009_banner_limits.sql. All the service role's alone: the client's update
-- grant on profiles is by column, and none of these is on it.
alter table public.profiles
  add column banner_at timestamptz,
  add column banner_ext text check (banner_ext in ('webp', 'jpg')),
  add constraint profiles_banner_ext_set check ((banner_at is null) = (banner_ext is null)),
  add column banner_hidden boolean not null default false,
  add column banner_busy_until timestamptz,
  add column banner_day date,
  add column banner_day_count integer not null default 0 check (banner_day_count >= 0);

-- The server's claim before it writes, as in 20261204000009_banner_limits.sql: one every 30 s and 20 a
-- UTC day per player, taken atomically (one update of their row, which locks it); an upload counts
-- toward the day, a removal does not, and either holds the slot for 30 s, so one player's upload and
-- removal never run at once. An upload needs the player to be supporter_active: 'not_supporter' when
-- they are not, nothing recorded; a removal needs nothing, so a lapsed supporter may take theirs down.
-- 'ok' when the slot is taken (and, for an upload, counted); 'too_fast' while it is held or the day's
-- 20 uploads are spent, nothing recorded; 'no_profile' for a player with no profile.
create function public.banner_claim(p_user uuid, p_upload boolean) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  today date := (now() at time zone 'utc')::date;
begin
  if p_upload and not public.supporter_active(p_user) then
    return case when exists (select 1 from public.profiles p where p.id = p_user) then 'not_supporter' else 'no_profile' end;
  end if;
  update public.profiles p
  set banner_busy_until = now() + interval '30 seconds',
      banner_day = case when p_upload then today else p.banner_day end,
      banner_day_count = case
        when not p_upload then p.banner_day_count
        when p.banner_day = today then p.banner_day_count + 1
        else 1 end
  where p.id = p_user
    and (p.banner_busy_until is null or p.banner_busy_until <= now())
    and (not p_upload or p.banner_day is distinct from today or p.banner_day_count < 20);
  if found then
    return 'ok';
  end if;
  return case when exists (select 1 from public.profiles p where p.id = p_user) then 'too_fast' else 'no_profile' end;
end;
$$;

-- For the daily cleanup (src/server/cleanup.ts, cleanupBanners): the players whose banner goes, who
-- have a file in the bucket or a stamp: banned, hidden, or whose supporter time ended before p_before
-- (the server passes 60 days ago: a lapsed supporter's file is kept that long, so returning restores
-- it) or who have none at all (every grant revoked). In id order, p_limit at most. The server then
-- removes the file and clears the stamp. Definer rights: storage.objects is closed to the API roles by
-- row-level security, and the owner (postgres) reads it.
create function public.banner_lapsed_owners(p_before timestamptz, p_limit integer) returns setof uuid
  language sql stable security definer set search_path = ''
  as $$
  select p.id from public.profiles p
  where (p.banned or p.banner_hidden or p.supporter_until is null or p.supporter_until < p_before)
    and (p.banner_at is not null or exists (
      select 1 from storage.objects o
      where o.bucket_id = 'banners' and o.name in (p.id::text || '/banner.webp', p.id::text || '/banner.jpg')))
  order by p.id
  limit p_limit
$$;

revoke execute on function public.banner_claim(uuid, boolean), public.banner_lapsed_owners(timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.banner_claim(uuid, boolean), public.banner_lapsed_owners(timestamptz, integer)
  to service_role;

-- badges_of as in 20261204000020_badges.sql, the supporter entry with a 'tier' key more: 1, 2 or 3 from
-- the player's supporter_months (1, 6 and 24 months and up, TIER_MONTHS of src/account/supporter.ts),
-- never under 1 (badgeTierOf there: the badge is kept when revokes take the months under 1). Kept after
-- the time lapses, as the badge is. Every other entry is as it was. Internal, as before.
create or replace function public.badges_of(p_user uuid) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select coalesce(jsonb_agg(
    jsonb_build_object('id', b.badge, 'at', b.at, 'backfill', b.backfill, 'boards', x.boards)
      || case when b.badge = 'supporter' then jsonb_build_object('tier',
           (select case when p.supporter_months >= 24 then 3 when p.supporter_months >= 6 then 2 else 1 end
            from public.profiles p where p.id = b.user_id))
         else '{}'::jsonb end
    order by l.ord), '[]'::jsonb)
  from public.badges b
  join public.badge_list() l on l.id = b.badge
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('drill', d.drill, 'duration_ms', d.duration_ms) order by d.ord), '[]'::jsonb) as boards
    from public.boards() d
    where exists (
      select 1 from public.badge_runs r
      where r.user_id = b.user_id and r.badge = b.badge and r.drill = d.drill and r.duration_ms = d.duration_ms)
  ) x
  where b.user_id = p_user
$$;

revoke execute on function public.badges_of(uuid) from public, anon, authenticated, service_role;

-- profile_page as in 20261204000023_banners_out.sql, with four keys more: 'supporter' (supporter_active),
-- 'supporter_tier' (0 to 3 from supporter_months: 1, 6 and 24 months and up, TIER_MONTHS of
-- src/account/supporter.ts; kept after the time lapses, as the badge is), 'name_colour' (null unless
-- supporter_active) and 'banner': the custom banner's path in the banners bucket with `?v=` its stamp
-- in ms (`<id>/banner.<banner_ext>?v=<ms>`), null unless supporter_active, the server's stamp is set and the
-- owner has not hidden it (the banner columns are added in the banner section below, before this
-- runs). A banned profile is still no page. Its grants are stated again.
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
    'badges', public.badges_of(p.id),
    'supporter', v.active,
    'supporter_tier', case when p.supporter_months >= 24 then 3 when p.supporter_months >= 6 then 2
      when p.supporter_months >= 1 then 1 else 0 end,
    'name_colour', case when v.active then p.name_colour end,
    'banner', case when v.active and not p.banner_hidden and p.banner_at is not null and p.banner_ext is not null
      then p.id::text || '/banner.' || p.banner_ext || '?v=' || floor(extract(epoch from p.banner_at) * 1000)::bigint::text end)
  from public.profiles p
  cross join lateral (select public.supporter_active(p.id) as active) v
  cross join lateral (
    select count(*) as runs, coalesce(sum(r.played_ms), 0) as played_ms, count(distinct r.drill) as drills
    from public.runs r where r.user_id = p.id
  ) s
  where p.handle = lower(p_handle) and not p.banned
$$;

revoke execute on function public.profile_page(text) from public, anon, authenticated;
grant execute on function public.profile_page(text) to anon, authenticated, service_role;

-- The boards as in 20261204000020_badges.sql, each row with its name colour (null unless the player is
-- supporter_active) and its badge tier (1 to 3 from supporter_months, as badges_of's, when the badge the
-- row shows is supporter; else null) after the same 13 columns in the same order; an app that reads the
-- columns by name sees no change. A new result type needs a drop, and the drop loses the grants: they
-- are stated again below. The page is cut first, so badge_shown and supporter_active run for the
-- returned rows only.
drop function public.board_page(text, integer, timestamptz, integer, integer);
drop function public.board_rank(text, integer, timestamptz, uuid);

-- A page of a board: p_limit rows (held to 1..100, 100 when null) after the first p_offset.
create function public.board_page(p_drill text, p_duration_ms integer, p_since timestamptz, p_limit integer, p_offset integer)
  returns table (rank bigint, total bigint, user_id uuid, handle text, avatar_url text, country text, run_id uuid,
    score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean, badge text,
    name_colour text, badge_tier integer)
  language sql stable security definer set search_path = ''
  as $$
  select b.rank, b.total, b.user_id, b.handle, b.avatar_url, b.country, b.run_id, b.score, b.accuracy, b.cm360, b.at,
    b.has_log, w.badge,
    case when public.supporter_active(b.user_id) then p.name_colour end,
    case when w.badge = 'supporter' then
      case when p.supporter_months >= 24 then 3 when p.supporter_months >= 6 then 2 else 1 end end
  from (
    select * from public.board_ranked(p_drill, p_duration_ms, p_since) r
    order by r.rank
    limit greatest(1, least(coalesce(p_limit, 100), 100))
    offset greatest(coalesce(p_offset, 0), 0)
  ) b
  join public.profiles p on p.id = b.user_id
  cross join lateral (select public.badge_shown(b.user_id, p.badge) as badge) w
  order by b.rank
$$;

-- A player's row of a board, if they are on it.
create function public.board_rank(p_drill text, p_duration_ms integer, p_since timestamptz, p_user uuid)
  returns table (rank bigint, total bigint, user_id uuid, handle text, avatar_url text, country text, run_id uuid,
    score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean, badge text,
    name_colour text, badge_tier integer)
  language sql stable security definer set search_path = ''
  as $$
  select b.rank, b.total, b.user_id, b.handle, b.avatar_url, b.country, b.run_id, b.score, b.accuracy, b.cm360, b.at,
    b.has_log, w.badge,
    case when public.supporter_active(b.user_id) then p.name_colour end,
    case when w.badge = 'supporter' then
      case when p.supporter_months >= 24 then 3 when p.supporter_months >= 6 then 2 else 1 end end
  from (select * from public.board_ranked(p_drill, p_duration_ms, p_since) r where r.user_id = p_user) b
  join public.profiles p on p.id = b.user_id
  cross join lateral (select public.badge_shown(b.user_id, p.badge) as badge) w
$$;

revoke execute on function public.board_page(text, integer, timestamptz, integer, integer),
  public.board_rank(text, integer, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.board_page(text, integer, timestamptz, integer, integer),
  public.board_rank(text, integer, timestamptz, uuid)
  to anon, authenticated, service_role;

-- The daily board as in 20261204000021_daily.sql, each row with its name colour (null unless the player
-- is supporter_active) after the same 12 columns in the same order, as board_page carries it (a daily
-- row has no badge). daily_page's new result type needs a drop, and the drop loses the grants: they are
-- stated again below. daily_me's row gains the 'name_colour' key; its result type (jsonb) is unchanged.
-- The page is cut first, so supporter_active runs for the returned rows only.
drop function public.daily_page(integer, integer, integer);

-- A page of a daily board: p_limit rows (held to 1..100, 100 when null) after the first p_offset.
create function public.daily_page(p_day integer, p_limit integer, p_offset integer)
  returns table (rank bigint, total bigint, user_id uuid, handle text, avatar_url text, country text, run_id uuid,
    score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean,
    name_colour text)
  language sql stable security definer set search_path = ''
  as $$
  select w.rank, w.total, w.user_id, w.handle, w.avatar_url, w.country, w.run_id, w.score, w.accuracy, w.cm360, w.at,
    w.has_log, case when public.supporter_active(w.user_id) then p.name_colour end
  from (
    select * from public.daily_window(p_day) d
    order by d.rank
    limit greatest(1, least(coalesce(p_limit, 100), 100))
    offset greatest(coalesce(p_offset, 0), 0)
  ) w
  join public.profiles p on p.id = w.user_id
  order by w.rank
$$;

-- A player's row of a daily board (null when they are not on it) and their streak, as in
-- 20261204000021_daily.sql, the row with its name colour:
-- { "row": { rank, total, user_id, handle, avatar_url, country, run_id, score, accuracy, cm360, at, has_log, name_colour } | null,
--   "streak": { best, last_day, last_run } }.
create or replace function public.daily_me(p_day integer, p_user uuid) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object(
    'row', (select to_jsonb(w) || jsonb_build_object('name_colour', case when public.supporter_active(w.user_id) then p.name_colour end)
            from public.daily_window(p_day) w
            join public.profiles p on p.id = w.user_id
            where w.user_id = p_user),
    'streak', coalesce(
      (select jsonb_build_object('best', s.best, 'last_day', s.last_day, 'last_run', s.last_run)
       from public.daily_streak(p_user) s where p_user = (select auth.uid())),
      jsonb_build_object('best', 0, 'last_day', null, 'last_run', 0)))
$$;

revoke execute on function public.daily_page(integer, integer, integer), public.daily_me(integer, uuid)
  from public, anon, authenticated;
grant execute on function public.daily_page(integer, integer, integer), public.daily_me(integer, uuid)
  to anon, authenticated, service_role;

-- room_state as in 20261204000022_rooms.sql, each member with 'name_colour' (null unless the member is
-- supporter_active). Its grants are stated again.
create or replace function public.room_state(p_code text) returns jsonb
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  me uuid := (select auth.uid());
  rid uuid;
  mem public.room_members;
  e record;
  changed boolean;
  open_n integer;
  pk jsonb;
  r public.rooms;
begin
  if me is null or not exists (select 1 from public.profiles p where p.id = me and not p.banned) then
    return jsonb_build_object('error', 'banned');
  end if;
  -- A plain select: membership is proven before room_enter takes the row lock, so a stranger locks nothing.
  select x.id into rid from public.rooms x where x.code = upper(p_code) and x.closed_at is null;
  if rid is not null then
    select * into mem from public.room_members m where m.room_id = rid and m.user_id = me;
  end if;
  if mem.user_id is null then
    pk := public.room_peek(p_code);
    if pk is null or pk ? 'error' then return pk; end if;
    return jsonb_build_object('member', false, 'kicked', false, 'peek', pk);
  end if;
  if mem.kicked or mem.left_at is not null then
    return jsonb_build_object('member', false, 'kicked', mem.kicked, 'peek', public.room_peek_of(rid));
  end if;

  select * into e from public.room_enter(p_code);
  if e.o_error is not null then
    -- closed or left between the plain select and the lock: read again as the caller now is
    if e.o_error = 'not_found' then return null; end if;
    return jsonb_build_object('member', false, 'kicked', false, 'peek', public.room_peek_of(rid));
  end if;
  changed := coalesce(e.o_tidied, false);
  select x.round into open_n from public.room_rounds x where x.room_id = rid and x.closed_at is null and x.deadline < now();
  if open_n is not null and public.room_settle(rid, open_n) then
    changed := true;
  end if;
  if changed then
    perform public.room_nudge(rid);
  end if;

  select * into r from public.rooms x where x.id = rid;
  return jsonb_build_object(
    'id', r.id,
    'code', r.code,
    'host', r.host,
    'public', r.public,
    'locked', r.locked,
    'settings', r.settings,
    'match', r.match,
    'phase', public.room_phase(r.id),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'user_id', m.user_id,
          'handle', p.handle,
          'avatar_url', public.avatar_shown(p.id, p.avatar_url),
          'name_colour', case when public.supporter_active(p.id) then p.name_colour end,
          'ready_at', public.room_ms(m.ready_at),
          'watching', m.watching,
          'joined_at', public.room_ms(m.joined_at),
          'seen_at', public.room_ms(m.seen_at))
        order by m.joined_at, m.user_id), '[]'::jsonb)
      from public.room_members m
      left join public.profiles p on p.id = m.user_id
      where m.room_id = r.id and not m.kicked and m.left_at is null),
    'round', (
      select jsonb_build_object(
          'round', x.round,
          'match', x.match,
          'config', x.config,
          'seed', case when me = any(x.roster) then x.seed end,
          'twist', x.twist,
          'go_at', public.room_ms(x.go_at),
          'deadline', public.room_ms(x.deadline),
          'roster', to_jsonb(x.roster),
          'closed', x.closed_at is not null)
      from public.room_rounds x
      where x.room_id = r.id and x.match = r.match
      order by x.round desc
      limit 1),
    'results', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'round', y.round,
          'user_id', y.user_id,
          'handle', p.handle,
          'avatar_url', public.avatar_shown(p.id, p.avatar_url),
          'status', y.status,
          'score', y.score,
          'hits', y.hits,
          'shots', y.shots,
          'accuracy', y.accuracy,
          'place', y.place,
          'points', y.points)
        order by y.round, y.place, y.user_id), '[]'::jsonb)
      from public.room_results y
      join public.room_rounds x on x.room_id = y.room_id and x.round = y.round
      left join public.profiles p on p.id = y.user_id
      where x.room_id = r.id and x.match = r.match and x.closed_at is not null),
    'now', public.room_ms(clock_timestamp()));
end;
$$;

revoke execute on function public.room_state(text) from public, anon, authenticated, service_role;
grant execute on function public.room_state(text) to authenticated;

reset lock_timeout;
