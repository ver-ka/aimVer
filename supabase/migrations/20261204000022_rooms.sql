-- aimver accounts: rooms (multiplayer invite rooms), part 1: rooms, their members, the lobby calls, the
-- Realtime channel policies and the nudges. Part 2 (rounds and results) extends this file.
--
-- A room is a 4-character code (the alphabet of src/rooms/code.ts, no look-alikes), unique among rooms
-- not closed, with a host, a public flag, a lock and its settings (the server resolves and checks them;
-- they are stored as given). Members are rows of room_members; a current member is one not kicked and
-- not left (left_at null). Ready means ready_at is not null.
--
-- The rules (the fake, src/account/fake/rooms.ts, keeps them; the placement and points of part 2 are
-- src/rooms/score.ts; supabase/tests/rooms.test.ts holds them). The numbers are src/rooms/constants.ts,
-- written here as literals: ROOM_MAX 8, ROOMS_OPEN_MAX 40, ROOMS_MADE_HOUR_MAX 10, ROOM_JOINS_HOUR_MAX 60,
-- ROOM_PEEKS_HOUR_MAX 120, HOST_AWAY_MS 60 s, MEMBER_STALE_MS 10 min.
-- - Every member call first checks the caller (a profile, not banned, else 'banned'), finds the open
--   room by its upper-cased code ('not_found') and the caller's current membership ('not_member'), marks
--   the caller seen (a page that calls is open), tidies the room, acts, bumps touched_at and nudges.
-- - The tidy: a current member who is banned or unseen for MEMBER_STALE_MS is left; a host who is gone,
--   left, kicked or unseen for HOST_AWAY_MS hands host to the present member (seen within HOST_AWAY_MS)
--   who joined first; a room with no current member is closed. It nudges only when it changed something.
-- - room_seen nudges only when its tidy changed something (a seen time is not a change members re-read).
-- - Creates: a create first closes open rooms with no current member seen within MEMBER_STALE_MS (rooms
--   everyone left without a leave would otherwise hold ROOMS_OPEN_MAX until the daily cron); a player who
--   hosts an open room, or is a current member of one, makes no other ('have_room', with that room's code).
-- - Every bulk close of rooms (the create's sweep here, the daily cron's idle close of part 2 or Task 9)
--   locks its rows first in id order and skips rows a member call holds (select … order by r.id for
--   update skip locked), so two bulk closes never deadlock and a room in use is not closed under it.
-- - Limits answer before any lookup, so they tell nothing about a code: past ROOM_JOINS_HOUR_MAX join
--   attempts or ROOM_PEEKS_HOUR_MAX peeks in the last hour the answer is 'too_fast' for any code, and
--   nothing more is recorded (room_limits holds at most the limit per player per hour). Each count runs
--   under a per-player transaction advisory lock (two keys: hashtext of the function's name, hashtext of
--   the player), so parallel calls cannot pass the limit; creates count under room_create's own lock.
-- - Joins: every attempt counts toward ROOM_JOINS_HOUR_MAX; a kicked player never comes back; a locked
--   room takes back only a member who left (not kicked) under MEMBER_STALE_MS ago; a ninth current
--   member is refused under the room row's lock, so two joins at once cannot make nine.
--
-- Clients have nothing on the tables (rooms, room_members, room_limits): RLS is on, every grant revoked,
-- no policies, the daily's pattern. Signed-in members act through the member calls (authenticated only);
-- a signed-in player reads room_peek (limited, so the code space cannot be walked; a signed-out
-- visitor of a room link is told to sign in; it writes, so call it with POST, never a read-only GET)
-- and anyone reads rooms_public (public rooms only); the server (service role) makes and joins
-- rooms through room_create and room_join. room_nudge, room_tidy, room_sweep, room_enter and
-- room_after are internal.
--
-- Realtime: a room's channel is the private topic room:<room uuid> (the uuid, so a topic is not guessed
-- from a code). Every write that changes a room sends a 'nudge' broadcast there from the database
-- (realtime.send, inside an exception handler so a failed send never fails the write); members re-read
-- the room on it. The two policies below open realtime.messages (receive, and send or track presence) to
-- a current member of the open room the topic names, through room_topic_member (security definer, so the
-- policy reads no table itself). Never enable RLS on realtime.messages here: Supabase ships it on, and
-- that statement fails the whole migration with 42501 (insufficient privilege). Supabase caches a
-- channel's policies for the connection's life, so a kicked member's open subscription hears until it
-- resubscribes (the spec's known limit); everything that matters goes through the member calls, which
-- check membership on every call.
--
-- An app deployed before this migration keeps working on it: every name here is new. The foreign keys
-- take a short SHARE ROW EXCLUSIVE lock on auth.users, and the policies a short lock on realtime.messages;
-- a lock it cannot get in 5 s fails the migration (lock_timeout) rather than hold sign-ups or Realtime
-- queued behind it. The migration is one transaction, so a failure leaves nothing: rerun it then.

set lock_timeout = '5s';

-- Tables ------------------------------------------------------------------------------------------

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}$'),
  -- a later ranked mode is another kind, not another table
  kind text not null default 'custom' check (kind = 'custom'),
  host uuid references auth.users on delete set null,
  public boolean not null default false,
  locked boolean not null default false,
  settings jsonb not null,
  match integer not null default 1,
  created_at timestamptz not null default now(),
  touched_at timestamptz not null default now(),
  closed_at timestamptz
);
create unique index rooms_code_open on public.rooms (code) where closed_at is null;
create index rooms_public_open on public.rooms (created_at) where closed_at is null and public;
create index rooms_host on public.rooms (host);

create table public.room_members (
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  joined_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  ready_at timestamptz,
  watching boolean not null default false,
  kicked boolean not null default false,
  left_at timestamptz,
  primary key (room_id, user_id)
);
create index room_members_user on public.room_members (user_id);

-- Each create, join attempt and peek of a player, for the hourly limits.
create table public.room_limits (
  user_id uuid not null references auth.users on delete cascade,
  kind text not null check (kind in ('create', 'join', 'peek')),
  at timestamptz not null default now()
);
create index room_limits_user on public.room_limits (user_id, kind, at);

alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.room_limits enable row level security;
revoke all on public.rooms, public.room_members, public.room_limits from anon, authenticated;

-- Internal ----------------------------------------------------------------------------------------

-- A nudge to the room's channel: members re-read the room. Never fails the caller's write.
create function public.room_nudge(p_room uuid) returns void
  language plpgsql volatile security definer set search_path = ''
  as $$
begin
  perform realtime.send(jsonb_build_object('v', (extract(epoch from clock_timestamp()) * 1000)::bigint), 'nudge', 'room:' || p_room::text, true);
exception when others then
  null; -- a failed send never fails the write (Supabase: a database broadcast fails until a client has joined that day)
end;
$$;

-- The tidy's work, without the nudge (the rule above); true when it changed something. Callers hold the
-- room row's lock.
create function public.room_sweep(p_room uuid) returns boolean
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  changed boolean := false;
  n integer;
  cur uuid;
  heir uuid;
begin
  -- banned, or unseen for MEMBER_STALE_MS (10 min): left
  update public.room_members m set left_at = now(), ready_at = null
  where m.room_id = p_room and not m.kicked and m.left_at is null
    and (m.seen_at < now() - interval '600 seconds'
      or not exists (select 1 from public.profiles p where p.id = m.user_id and not p.banned));
  get diagnostics n = row_count;
  changed := n > 0;

  -- a host gone, left, kicked or unseen for HOST_AWAY_MS (60 s) hands host to the first-joined present member
  select r.host into cur from public.rooms r where r.id = p_room;
  if cur is null or not exists (
    select 1 from public.room_members m
    where m.room_id = p_room and m.user_id = cur and not m.kicked and m.left_at is null and m.seen_at >= now() - interval '60 seconds'
  ) then
    select m.user_id into heir from public.room_members m
    where m.room_id = p_room and not m.kicked and m.left_at is null and m.seen_at >= now() - interval '60 seconds'
    order by m.joined_at, m.user_id
    limit 1;
    if heir is not null and heir is distinct from cur then
      update public.rooms r set host = heir where r.id = p_room;
      changed := true;
    end if;
  end if;

  -- no current member: closed
  if not exists (select 1 from public.room_members m where m.room_id = p_room and not m.kicked and m.left_at is null) then
    update public.rooms r set closed_at = now() where r.id = p_room and r.closed_at is null;
    get diagnostics n = row_count;
    changed := changed or n > 0;
  end if;
  return changed;
end;
$$;

-- The tidy (the rule above), nudging only when it changed something.
create function public.room_tidy(p_room uuid) returns void
  language plpgsql volatile security definer set search_path = ''
  as $$
begin
  if public.room_sweep(p_room) then
    perform public.room_nudge(p_room);
  end if;
end;
$$;

-- The start of every member call: checks the caller, locks the open room of p_code, requires the
-- caller's current membership, marks the caller seen and sweeps. Gives the room, its host after the
-- sweep, whether the sweep changed something, or an error ('banned', 'not_found', 'not_member') and no room.
create function public.room_enter(p_code text, out o_id uuid, out o_host uuid, out o_tidied boolean, out o_error text)
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  me uuid := (select auth.uid());
begin
  o_tidied := false;
  if me is null or not exists (select 1 from public.profiles p where p.id = me and not p.banned) then
    o_error := 'banned';
    return;
  end if;
  select r.id into o_id from public.rooms r where r.code = upper(p_code) and r.closed_at is null for update;
  if o_id is null then
    o_error := 'not_found';
    return;
  end if;
  update public.room_members m set seen_at = now()
  where m.room_id = o_id and m.user_id = me and not m.kicked and m.left_at is null;
  if not found then
    o_id := null;
    o_error := 'not_member';
    return;
  end if;
  o_tidied := public.room_sweep(o_id);
  select r.host into o_host from public.rooms r where r.id = o_id;
end;
$$;

-- The end of every member call: an 'ok' bumps touched_at; a change (p_changed) nudges once. Gives p_result.
create function public.room_after(p_room uuid, p_changed boolean, p_result text) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
begin
  if p_result = 'ok' then
    update public.rooms r set touched_at = now() where r.id = p_room;
  end if;
  if p_changed then
    perform public.room_nudge(p_room);
  end if;
  return p_result;
end;
$$;

revoke execute on function public.room_nudge(uuid), public.room_sweep(uuid), public.room_tidy(uuid), public.room_enter(text),
  public.room_after(uuid, boolean, text)
  from public, anon, authenticated, service_role;

-- Member calls (authenticated, the caller only). Each answers 'ok' or an error code. -------------

-- The open page's ping (every SEEN_EVERY_MS): marks the caller seen; nudges only when the tidy changed something.
create function public.room_seen(p_code text) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  e record;
begin
  select * into e from public.room_enter(p_code);
  if e.o_error is not null then return e.o_error; end if;
  return public.room_after(e.o_id, e.o_tidied, 'ok');
end;
$$;

create function public.room_ready(p_code text, p_on boolean) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  e record;
begin
  select * into e from public.room_enter(p_code);
  if e.o_error is not null then return e.o_error; end if;
  update public.room_members m set ready_at = case when p_on then now() end
  where m.room_id = e.o_id and m.user_id = (select auth.uid());
  return public.room_after(e.o_id, true, 'ok');
end;
$$;

-- Sit out the next rounds; watching also clears ready.
create function public.room_watch(p_code text, p_on boolean) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  e record;
begin
  select * into e from public.room_enter(p_code);
  if e.o_error is not null then return e.o_error; end if;
  update public.room_members m set watching = coalesce(p_on, false), ready_at = case when p_on then null else m.ready_at end
  where m.room_id = e.o_id and m.user_id = (select auth.uid());
  return public.room_after(e.o_id, true, 'ok');
end;
$$;

-- Host only. A kicked player never rejoins this room. Kicking oneself is 'busy'; a player with no
-- membership row is 'not_member'.
create function public.room_kick(p_code text, p_user uuid) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  e record;
begin
  select * into e from public.room_enter(p_code);
  if e.o_error is not null then return e.o_error; end if;
  if e.o_host is distinct from (select auth.uid()) then return public.room_after(e.o_id, e.o_tidied, 'not_host'); end if;
  if p_user = e.o_host then return public.room_after(e.o_id, e.o_tidied, 'busy'); end if;
  update public.room_members m set kicked = true, ready_at = null where m.room_id = e.o_id and m.user_id = p_user;
  if not found then return public.room_after(e.o_id, e.o_tidied, 'not_member'); end if;
  return public.room_after(e.o_id, true, 'ok');
end;
$$;

-- Host only; the new host must be a current member.
create function public.room_make_host(p_code text, p_user uuid) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  e record;
begin
  select * into e from public.room_enter(p_code);
  if e.o_error is not null then return e.o_error; end if;
  if e.o_host is distinct from (select auth.uid()) then return public.room_after(e.o_id, e.o_tidied, 'not_host'); end if;
  if not exists (
    select 1 from public.room_members m where m.room_id = e.o_id and m.user_id = p_user and not m.kicked and m.left_at is null
  ) then
    return public.room_after(e.o_id, e.o_tidied, 'not_member');
  end if;
  update public.rooms r set host = p_user where r.id = e.o_id;
  return public.room_after(e.o_id, true, 'ok');
end;
$$;

-- Host only: listed on /rooms (while open, not locked and not full).
create function public.room_public(p_code text, p_on boolean) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  e record;
begin
  select * into e from public.room_enter(p_code);
  if e.o_error is not null then return e.o_error; end if;
  if e.o_host is distinct from (select auth.uid()) then return public.room_after(e.o_id, e.o_tidied, 'not_host'); end if;
  update public.rooms r set public = coalesce(p_on, false) where r.id = e.o_id;
  return public.room_after(e.o_id, true, 'ok');
end;
$$;

-- Host only: a locked room takes no newcomer (room_join).
create function public.room_lock(p_code text, p_on boolean) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  e record;
begin
  select * into e from public.room_enter(p_code);
  if e.o_error is not null then return e.o_error; end if;
  if e.o_host is distinct from (select auth.uid()) then return public.room_after(e.o_id, e.o_tidied, 'not_host'); end if;
  update public.rooms r set locked = coalesce(p_on, false) where r.id = e.o_id;
  return public.room_after(e.o_id, true, 'ok');
end;
$$;

-- Leaves the room: a host's leave hands host on at once, and the last leave closes the room.
create function public.room_leave(p_code text) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  e record;
begin
  select * into e from public.room_enter(p_code);
  if e.o_error is not null then return e.o_error; end if;
  update public.room_members m set left_at = now(), ready_at = null
  where m.room_id = e.o_id and m.user_id = (select auth.uid());
  perform public.room_sweep(e.o_id);
  return public.room_after(e.o_id, true, 'ok');
end;
$$;

-- The channel policies' check: true when p_topic is room:<uuid> of an open room where the caller is a
-- current member. Runs as the policy's caller (authenticated); reads the tables as its owner.
create function public.room_topic_member(p_topic text) returns boolean
  language plpgsql stable security definer set search_path = ''
  as $$
begin
  if p_topic is null or p_topic !~ '^room:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    return false;
  end if;
  return exists (
    select 1
    from public.rooms r
    join public.room_members m on m.room_id = r.id
    where r.id = substr(p_topic, 6)::uuid and r.closed_at is null
      and m.user_id = (select auth.uid()) and not m.kicked and m.left_at is null
  );
end;
$$;

revoke execute on function public.room_seen(text), public.room_ready(text, boolean), public.room_watch(text, boolean),
  public.room_kick(text, uuid), public.room_make_host(text, uuid), public.room_public(text, boolean),
  public.room_lock(text, boolean), public.room_leave(text), public.room_topic_member(text)
  from public, anon, authenticated, service_role;
grant execute on function public.room_seen(text), public.room_ready(text, boolean), public.room_watch(text, boolean),
  public.room_kick(text, uuid), public.room_make_host(text, uuid), public.room_public(text, boolean),
  public.room_lock(text, boolean), public.room_leave(text), public.room_topic_member(text)
  to authenticated;

-- Public reads ------------------------------------------------------------------------------------

-- An open room's public facts, { code, settings, players, phase, public, locked }, or null. No member
-- list. players counts current members (watchers included). phase is 'lobby' until part 2 adds rounds.
-- A signed-in caller may peek ROOM_PEEKS_HOUR_MAX (120) times an hour; past that every code answers
-- { "error": "too_fast" } before any lookup, and nothing more is recorded. The server (no caller) is
-- not limited.
create function public.room_peek(p_code text) returns jsonb
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  me uuid := (select auth.uid());
begin
  if me is not null then
    perform pg_advisory_xact_lock(hashtext('room_peek'), hashtext(me::text));
    if (select count(*) from public.room_limits l where l.user_id = me and l.kind = 'peek' and l.at > now() - interval '1 hour') >= 120 then
      return jsonb_build_object('error', 'too_fast');
    end if;
    insert into public.room_limits (user_id, kind) values (me, 'peek');
  end if;
  return (select jsonb_build_object(
    'code', r.code,
    'settings', r.settings,
    'players', (select count(*) from public.room_members m where m.room_id = r.id and not m.kicked and m.left_at is null),
    'phase', 'lobby',
    'public', r.public,
    'locked', r.locked)
  from public.rooms r
  where r.code = upper(p_code) and r.closed_at is null);
end;
$$;

-- The peeks of open rooms that are public, not locked and not full (fewer than ROOM_MAX, 8, current
-- members), newest first; p_limit held to 1..50 (50 when null).
create function public.rooms_public(p_limit integer) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select coalesce(jsonb_agg(x.peek order by x.created_at desc, x.id), '[]'::jsonb)
  from (
    select r.id, r.created_at, jsonb_build_object('code', r.code, 'settings', r.settings, 'players', c.n, 'phase', 'lobby',
      'public', r.public, 'locked', r.locked) as peek
    from public.rooms r
    cross join lateral (
      select count(*) as n from public.room_members m where m.room_id = r.id and not m.kicked and m.left_at is null
    ) c
    where r.closed_at is null and r.public and not r.locked and c.n < 8
    order by r.created_at desc, r.id
    limit greatest(1, least(coalesce(p_limit, 50), 50))
  ) x
$$;

revoke execute on function public.room_peek(text), public.rooms_public(integer) from public, anon, authenticated;
grant execute on function public.room_peek(text) to authenticated, service_role;
grant execute on function public.rooms_public(integer) to anon, authenticated, service_role;

-- The server's ------------------------------------------------------------------------------------

-- Makes a room of p_code (upper-cased) with p_user as host and first member: { "id": uuid }, or
-- { "error": 'too_fast' } (ROOMS_MADE_HOUR_MAX, 10, made in the last hour), 'busy' (ROOMS_OPEN_MAX, 40,
-- rooms open), 'have_room' with "code" (p_user hosts an open room or is a current member of one) or
-- 'taken' (an open room holds the code). First it closes open rooms with no current member seen within
-- MEMBER_STALE_MS (600 s), so rooms everyone abandoned free the cap at once (at most ROOMS_OPEN_MAX rows
-- to look at), locking them in id order and skipping rooms a member call holds (the bulk-close rule
-- above). Creates are few: one at a time (an advisory lock), so the counts hold.
create function public.room_create(p_user uuid, p_code text, p_settings jsonb) returns jsonb
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  rid uuid;
  mine text;
  c text := upper(p_code);
begin
  perform pg_advisory_xact_lock(hashtext('public.room_create'));
  update public.rooms r set closed_at = now()
  where r.id in (
    select a.id from public.rooms a
    where a.closed_at is null and not exists (
      select 1 from public.room_members m
      where m.room_id = a.id and not m.kicked and m.left_at is null and m.seen_at >= now() - interval '600 seconds'
    )
    order by a.id
    for update skip locked
  );
  if (select count(*) from public.room_limits l where l.user_id = p_user and l.kind = 'create' and l.at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('error', 'too_fast');
  end if;
  select r.code into mine
  from public.rooms r
  where r.closed_at is null and (r.host = p_user or exists (
    select 1 from public.room_members m where m.room_id = r.id and m.user_id = p_user and not m.kicked and m.left_at is null
  ))
  order by r.created_at desc
  limit 1;
  if mine is not null then
    return jsonb_build_object('error', 'have_room', 'code', mine);
  end if;
  if (select count(*) from public.rooms r where r.closed_at is null) >= 40 then
    return jsonb_build_object('error', 'busy');
  end if;
  if exists (select 1 from public.rooms r where r.code = c and r.closed_at is null) then
    return jsonb_build_object('error', 'taken');
  end if;
  insert into public.rooms (code, host, settings) values (c, p_user, p_settings) returning id into rid;
  insert into public.room_members (room_id, user_id) values (rid, p_user);
  insert into public.room_limits (user_id, kind) values (p_user, 'create');
  return jsonb_build_object('id', rid);
end;
$$;

-- Joins p_user to the open room of p_code: { "id": uuid } or { "error": … }, in this order: 'too_fast'
-- (ROOM_JOINS_HOUR_MAX, 60, attempts in the last hour; checked before the code is looked up, so it says
-- nothing about the code, and an attempt past it is not recorded); 'not_found'; 'kicked'; a current member gets { "id" } again (seen refreshed);
-- 'locked' (a locked room takes back only a member who left, not kicked, under MEMBER_STALE_MS ago);
-- 'full' (ROOM_MAX, 8, current members), counted under the room row's lock (for update) so two joins at
-- once cannot make nine. A left member coming back is current again, with ready and watching reset.
create function public.room_join(p_user uuid, p_code text) returns jsonb
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  rid uuid;
  lk boolean;
  mem public.room_members;
  tidied boolean;
begin
  perform pg_advisory_xact_lock(hashtext('room_join'), hashtext(p_user::text));
  if (select count(*) from public.room_limits l where l.user_id = p_user and l.kind = 'join' and l.at > now() - interval '1 hour') >= 60 then
    return jsonb_build_object('error', 'too_fast');
  end if;
  insert into public.room_limits (user_id, kind) values (p_user, 'join');
  select r.id, r.locked into rid, lk from public.rooms r where r.code = upper(p_code) and r.closed_at is null for update;
  if rid is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  select * into mem from public.room_members m where m.room_id = rid and m.user_id = p_user;
  if mem.kicked then
    return jsonb_build_object('error', 'kicked');
  end if;
  if mem.user_id is not null and mem.left_at is null then
    update public.room_members m set seen_at = now() where m.room_id = rid and m.user_id = p_user;
    if public.room_sweep(rid) then
      perform public.room_nudge(rid);
    end if;
    return jsonb_build_object('id', rid);
  end if;
  tidied := public.room_sweep(rid);
  if exists (select 1 from public.rooms r where r.id = rid and r.closed_at is not null) then
    if tidied then perform public.room_nudge(rid); end if;
    return jsonb_build_object('error', 'not_found');
  end if;
  if lk and not (mem.user_id is not null and mem.left_at > now() - interval '600 seconds') then
    if tidied then perform public.room_nudge(rid); end if;
    return jsonb_build_object('error', 'locked');
  end if;
  if (select count(*) from public.room_members m where m.room_id = rid and not m.kicked and m.left_at is null) >= 8 then
    if tidied then perform public.room_nudge(rid); end if;
    return jsonb_build_object('error', 'full');
  end if;
  insert into public.room_members (room_id, user_id) values (rid, p_user)
  on conflict (room_id, user_id) do update
    set joined_at = now(), seen_at = now(), ready_at = null, watching = false, left_at = null;
  update public.rooms r set touched_at = now() where r.id = rid;
  perform public.room_nudge(rid);
  return jsonb_build_object('id', rid);
end;
$$;

revoke execute on function public.room_create(uuid, text, jsonb), public.room_join(uuid, text) from public, anon, authenticated;
grant execute on function public.room_create(uuid, text, jsonb), public.room_join(uuid, text) to service_role;

-- Channel policies --------------------------------------------------------------------------------

create policy rooms_receive on realtime.messages for select to authenticated
  using (realtime.messages.extension in ('broadcast', 'presence') and public.room_topic_member((select realtime.topic())));
create policy rooms_send on realtime.messages for insert to authenticated
  with check (realtime.messages.extension in ('broadcast', 'presence') and public.room_topic_member((select realtime.topic())));

reset lock_timeout;
