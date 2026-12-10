-- aimver accounts: rooms (multiplayer invite rooms). Part 1: rooms, their members, the lobby calls, the
-- Realtime channel policies and the nudges. Part 2: rounds, results, the lazy close, placement, matches
-- and the cron's cleanup.
--
-- A room is a 4-character code (the alphabet of src/rooms/code.ts, no look-alikes), unique among rooms
-- not closed, with a host, a public flag, a lock and its settings (the server resolves and checks them;
-- they are stored as given). Members are rows of room_members; a current member is one not kicked and
-- not left (left_at null). Ready means ready_at is not null.
--
-- The rules (the fake, src/account/fake/rooms.ts, keeps them; the placement and points of part 2 are
-- src/rooms/score.ts; supabase/tests/rooms.test.ts holds them). The numbers are src/rooms/constants.ts,
-- written here as literals: ROOM_MAX 8, ROOMS_OPEN_MAX 40, ROOMS_MADE_HOUR_MAX 10, ROOM_JOINS_HOUR_MAX 60,
-- ROOM_PEEKS_HOUR_MAX 120, ROOM_STARTS_HOUR_MAX 120, ROOM_REPLAYS_SLOT_MAX 6, ROOM_REPLAYS_HOUR_MAX 300,
-- ROOM_REPLAY_CLAIM_MS 10 s, ROOM_ACTS_MAX 60 per ROOM_ACTS_WINDOW_MS 60 s, HOST_AWAY_MS 60 s,
-- MEMBER_STALE_MS 10 min.
-- - Every member call first checks the caller (a profile, not banned, else 'banned'), finds the open
--   room by its upper-cased code and the caller's current membership, both before the room's row is
--   locked ('not_found' for no such room and for a stranger alike, 'not_member' for a member who left or
--   was kicked), marks the caller seen (a page that calls is open), tidies the room,
--   acts, bumps touched_at and nudges. The server's room_settings and room_start answer a non-member
--   'not_found', as for no room, so they tell a stranger nothing about a code.
-- - The tidy: a current member who is banned or unseen for MEMBER_STALE_MS is left; a host who is gone,
--   left, kicked or unseen for HOST_AWAY_MS hands host to the present member (seen within HOST_AWAY_MS)
--   who joined first; a room with no current member is closed. It nudges only when it changed something.
-- - room_seen nudges only when its tidy changed something (a seen time is not a change members re-read).
-- - A member call that asks for what is already so (ready when ready, the same public, lock or host, a
--   kick of a kicked member, the same settings) writes no value and sends no nudge: it is answered as
--   room_seen is.
-- - Member writes (room_ready, room_watch, room_kick, room_make_host, room_public, room_lock,
--   room_new_match) are capped per member, with no new rows: a window on room_members (acts_at, acts_n)
--   takes ROOM_ACTS_MAX calls per ROOM_ACTS_WINDOW_MS; past it the call answers 'busy' before it marks
--   the caller seen, writes or nudges. Reads (room_state, room_seen) and room_leave are not counted.
-- - Creates: a create first closes open rooms with no current member seen within MEMBER_STALE_MS (rooms
--   everyone left without a leave would otherwise hold ROOMS_OPEN_MAX until the daily cron); a player who
--   is a current member of an open room makes no other ('have_room', with that room's code). A host who
--   left is no current member, so is not sent back to a room that refuses them.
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
-- Part 2's rules (more numbers: PRESENT_MS 45 s, START_ANYWAY_MS 15 s, ROUND_LEAD_MS 5 s,
-- ROUND_GRACE_MS 20 s, ROUND_WINS 3, ROOM_IDLE_MS 6 h, ROOM_KEEP_MS 24 h):
-- - A round (room_rounds) belongs to the room's current match. Its roster is the present (seen within
--   PRESENT_MS) non-watching current members when it starts (after start anyway, the ready ones), in
--   joined order. Its seed goes only to the roster (room_state), and only once the round exists.
-- - A result (room_results) is written once per roster player and round: a submit (room_submit), or a
--   dnf when the player is kicked, leaves or is removed by the tidy mid-round, or when the round closes
--   without their result. A player who already has a result keeps it.
-- - The lazy close (room_settle, through room_close_round): a round closes when every roster player
--   who still has an account has a result, or at the first read or submit after its deadline. Missing
--   players get dnf (0). Places: ok by score descending, equal scores sharing a place (rank()); void and
--   dnf share count(ok) + 1. Points: cardinality(roster) - place for ok, else 0. src/rooms/score.ts
--   (placeRound) is the same rule. Ties list in user_id order: a uuid sorts by its bytes, the same as
--   its lowercase text in the C collation, which is the JS's `<` on the ids.
-- - The phase (room_phase, src/rooms/state.ts phaseOf): no round of the current match is 'lobby'; an
--   open latest round is 'round'; then 'over' when the match is over (one round: a closed round; first
--   to 3: a current member with ROUND_WINS ok firsts in this match), else 'between'.
-- - Ready is asked once per match (lobby). Between rounds the host starts the next round at once. Settings
--   change only in the lobby. room_new_match (rematch in 'over', or end match between rounds whoever is
--   present; owner, 2026-12-09) moves to the next match: the lobby, ready cleared.
-- - A host starts at most ROOM_STARTS_HOUR_MAX rounds an hour ('too_fast'), counted under the room lock
--   once they are proven host; only a round written is recorded.
-- - Replays: the submit route asks room_round for a claim on the caller's slot (room, round, player)
--   before it unzips a log. One claim at a time ('pending' while one younger than ROOM_REPLAY_CLAIM_MS is
--   held; a claim lapses by itself, so a crashed function never holds the slot long), at most
--   ROOM_REPLAYS_SLOT_MAX for one slot and ROOM_REPLAYS_HOUR_MAX an hour for one player ('too_fast').
--   A claim is a room_limits row of kind 'replay' naming the slot. A forfeit asks no claim.
-- - room_state, room_round and room_submit prove membership (or the roster) with a plain select before
--   they take the room's row lock, as room_enter_as does: a stranger's call never locks a room row.
-- - A start, a submit, room_round and room_state mark their caller seen, so a running round's players
--   stay seen; a create's abandoned-room sweep also skips a room whose round is still before its
--   deadline.
-- - Every write that changes a room nudges once per call, however many things changed.
-- - rooms_cleanup (the daily cron): closes rooms untouched for ROOM_IDLE_MS, deletes rooms closed for
--   ROOM_KEEP_MS (their rounds and results go with them), and prunes room_limits rows older than an hour.
-- - Rooms have no inhuman-log check (owner); the server's replay check judges the score.
--
-- Clients have nothing on the tables (rooms, room_members, room_limits, room_rounds, room_results): RLS
-- is on, every grant revoked, no policies, the daily's pattern. Signed-in members act through the
-- member calls (authenticated only);
-- a signed-in player reads room_peek (limited, so the code space cannot be walked; a signed-out
-- visitor of a room link is told to sign in; it writes, so call it with POST, never a read-only GET)
-- and anyone reads rooms_public (public rooms with a member seen in the last HOST_AWAY_MS only); a member reads room_state (a stranger's
-- room_state is a room_peek, under the same limit) and the host calls room_new_match; the server
-- (service role) makes and joins rooms (room_create, room_join), sets them (room_settings, which needs
-- the server's decoding of a custom code), starts rounds (room_start), reads and writes results
-- (room_round, room_submit) and cleans up (rooms_cleanup). room_nudge, room_tidy, room_sweep,
-- room_enter, room_enter_as, room_after, room_ms, room_phase, room_peek_of, room_settle,
-- room_close_round and room_forfeit are internal.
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
  -- the member-write window: acts_n calls since acts_at (ROOM_ACTS_MAX per ROOM_ACTS_WINDOW_MS)
  acts_at timestamptz,
  acts_n integer not null default 0,
  primary key (room_id, user_id)
);
create index room_members_user on public.room_members (user_id);

-- Each create, join attempt, peek, start and replay claim of a player, for the hourly limits. A replay
-- claim names its slot (room_id, round); the others name none.
create table public.room_limits (
  user_id uuid not null references auth.users on delete cascade,
  kind text not null check (kind in ('create', 'join', 'peek', 'start', 'replay')),
  at timestamptz not null default now(),
  room_id uuid,
  round integer,
  check ((kind = 'replay') = (room_id is not null and round is not null))
);
create index room_limits_user on public.room_limits (user_id, kind, at);

-- A round of a room. config is the round's run config without sensitivity (settings->'config');
-- deadline is go_at + config's durationMs + ROUND_GRACE_MS.
create table public.room_rounds (
  room_id uuid not null references public.rooms on delete cascade,
  round integer not null check (round >= 1),
  match integer not null,
  config jsonb not null,
  seed bigint not null check (seed between 0 and 4294967295),
  twist text,
  go_at timestamptz not null,
  deadline timestamptz not null,
  roster uuid[] not null,
  closed_at timestamptz,
  primary key (room_id, round)
);

-- A roster player's result of a round. place and points are null until the round closes.
create table public.room_results (
  room_id uuid not null,
  round integer not null,
  user_id uuid not null references auth.users on delete cascade,
  status text not null check (status in ('ok', 'void', 'dnf')),
  reason text,
  score double precision not null check (score <> 'NaN' and score not in ('Infinity', '-Infinity')),
  hits integer not null check (hits >= 0),
  shots integer not null check (shots >= 0),
  accuracy double precision not null check (accuracy <> 'NaN' and accuracy not in ('Infinity', '-Infinity')),
  place integer,
  points integer,
  at timestamptz not null default now(),
  primary key (room_id, round, user_id),
  foreign key (room_id, round) references public.room_rounds on delete cascade
);
create index room_results_user on public.room_results (user_id);

alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.room_limits enable row level security;
alter table public.room_rounds enable row level security;
alter table public.room_results enable row level security;
revoke all on public.rooms, public.room_members, public.room_limits, public.room_rounds, public.room_results from anon, authenticated;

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

-- Internal helpers of part 2, used by the tidy and the member calls below. -------------------------

-- A time as epoch ms, as every answer gives times.
create function public.room_ms(p_at timestamptz) returns bigint
  language sql immutable set search_path = ''
  as $$
  select (extract(epoch from p_at) * 1000)::bigint
$$;

-- The room's phase (the rule above; src/rooms/state.ts phaseOf): 'lobby', 'round', 'between' or 'over'.
create function public.room_phase(p_room uuid) returns text
  language plpgsql stable security definer set search_path = ''
  as $$
declare
  r public.rooms;
  last_closed boolean;
begin
  select * into r from public.rooms x where x.id = p_room;
  if not found then return null; end if;
  select x.closed_at is not null into last_closed
  from public.room_rounds x where x.room_id = p_room and x.match = r.match
  order by x.round desc limit 1;
  if last_closed is null then return 'lobby'; end if;
  if not last_closed then return 'round'; end if;
  if r.settings->>'match' is distinct from 'ft3' then return 'over'; end if;
  -- first to 3: a current member with ROUND_WINS (3) ok firsts in this match's closed rounds
  if exists (
    select 1
    from public.room_results y
    join public.room_rounds x on x.room_id = y.room_id and x.round = y.round
    join public.room_members m on m.room_id = y.room_id and m.user_id = y.user_id and not m.kicked and m.left_at is null
    where y.room_id = p_room and x.match = r.match and x.closed_at is not null and y.status = 'ok' and y.place = 1
    group by y.user_id
    having count(*) >= 3
  ) then
    return 'over';
  end if;
  return 'between';
end;
$$;

-- The lazy close's work, without the nudge: closes round p_round when it is open and every roster
-- player with an account has a result, or its deadline has passed; writes the missing players' dnf,
-- the places and points (the rule above), closed_at and touched_at. True when it closed the round.
-- Callers hold the room row's lock; it locks the round row.
create function public.room_settle(p_room uuid, p_round integer) returns boolean
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  rr public.room_rounds;
begin
  select * into rr from public.room_rounds x where x.room_id = p_room and x.round = p_round for update;
  if not found or rr.closed_at is not null then return false; end if;
  if now() <= rr.deadline and exists (
    select 1 from unnest(rr.roster) u(id)
    where exists (select 1 from auth.users a where a.id = u.id)
      and not exists (select 1 from public.room_results y where y.room_id = p_room and y.round = p_round and y.user_id = u.id)
  ) then
    return false;
  end if;
  insert into public.room_results (room_id, round, user_id, status, reason, score, hits, shots, accuracy)
  select p_room, p_round, u.id, 'dnf', 'no_result', 0, 0, 0, 0
  from unnest(rr.roster) u(id)
  where exists (select 1 from auth.users a where a.id = u.id)
  on conflict do nothing;
  update public.room_results y
  set place = p.place, points = case when y.status = 'ok' then cardinality(rr.roster) - p.place else 0 end
  from (
    select z.user_id,
      case when z.status = 'ok' then (rank() over (order by (z.status = 'ok') desc, z.score desc))::integer
        else (count(*) filter (where z.status = 'ok') over ())::integer + 1 end as place
    from public.room_results z where z.room_id = p_room and z.round = p_round
  ) p
  where y.room_id = p_room and y.round = p_round and y.user_id = p.user_id;
  update public.room_rounds x set closed_at = now() where x.room_id = p_room and x.round = p_round;
  update public.rooms r set touched_at = now() where r.id = p_room;
  return true;
end;
$$;

-- The lazy close: locks the room, settles the round and nudges when it closed. Idempotent.
create function public.room_close_round(p_room uuid, p_round integer) returns void
  language plpgsql volatile security definer set search_path = ''
  as $$
begin
  perform 1 from public.rooms r where r.id = p_room for update;
  if public.room_settle(p_room, p_round) then
    perform public.room_nudge(p_room);
  end if;
end;
$$;

-- A dnf (reason p_reason) for p_user's slot on the room's open round, when they are on its roster and
-- have no result yet; then settles that round. True when it wrote or closed anything. Callers hold the
-- room row's lock and nudge.
create function public.room_forfeit(p_room uuid, p_user uuid, p_reason text) returns boolean
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  n integer;
  wrote integer;
begin
  select x.round into n from public.room_rounds x
  where x.room_id = p_room and x.closed_at is null and p_user = any(x.roster)
  order by x.round desc limit 1;
  if n is null then return false; end if;
  insert into public.room_results (room_id, round, user_id, status, reason, score, hits, shots, accuracy)
  values (p_room, n, p_user, 'dnf', p_reason, 0, 0, 0, 0)
  on conflict do nothing;
  get diagnostics wrote = row_count;
  return public.room_settle(p_room, n) or wrote > 0;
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
  gone uuid[];
  u uuid;
begin
  -- banned, or unseen for MEMBER_STALE_MS (10 min): left, with a dnf for their slot on the open round
  with g as (
    update public.room_members m set left_at = now(), ready_at = null
    where m.room_id = p_room and not m.kicked and m.left_at is null
      and (m.seen_at < now() - interval '600 seconds'
        or not exists (select 1 from public.profiles p where p.id = m.user_id and not p.banned))
    returning m.user_id
  )
  select coalesce(array_agg(g.user_id), '{}') into gone from g;
  changed := cardinality(gone) > 0;
  foreach u in array gone loop
    perform public.room_forfeit(p_room, u, 'removed');
  end loop;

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

-- The start of every member call (and of the server's room_settings and room_start, for p_user):
-- checks the caller, requires the caller's current membership of the open room of p_code, then locks
-- the room, marks the caller seen and sweeps. A caller who is no current member is refused before the
-- room's row is locked, so a stranger's probe never holds up its members. Gives the room, its host
-- after the sweep, whether the sweep changed something, or an error and no room: 'banned';
-- 'not_found' for no open room of the code and for a caller with no membership row in it (a stranger
-- learns nothing about a code); 'not_member' for a member who left or was kicked.
-- With p_act (a member write), the caller's write window is counted under the lock first: past
-- ROOM_ACTS_MAX (60) in ROOM_ACTS_WINDOW_MS (60 s) the answer is 'busy', nothing written.
create function public.room_enter_as(p_user uuid, p_code text, p_act boolean default false, out o_id uuid, out o_host uuid, out o_tidied boolean, out o_error text)
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  me uuid := p_user;
begin
  o_tidied := false;
  if me is null or not exists (select 1 from public.profiles p where p.id = me and not p.banned) then
    o_error := 'banned';
    return;
  end if;
  select r.id into o_id from public.rooms r where r.code = upper(p_code) and r.closed_at is null;
  if o_id is null then
    o_error := 'not_found';
    return;
  end if;
  if not exists (select 1 from public.room_members m where m.room_id = o_id and m.user_id = me and not m.kicked and m.left_at is null) then
    -- A former member (left or kicked) knows the code: 'not_member'. A stranger gets 'not_found', as for
    -- no room, so no member call tells a stranger whether a code is live.
    o_error := case when exists (select 1 from public.room_members m where m.room_id = o_id and m.user_id = me) then 'not_member' else 'not_found' end;
    o_id := null;
    return;
  end if;
  -- A member: the room's row lock, and both checks again under it (the room may have closed, or the
  -- caller been removed, since).
  select r.id into o_id from public.rooms r where r.id = o_id and r.closed_at is null for update;
  if o_id is null then
    o_error := 'not_found';
    return;
  end if;
  if p_act then
    update public.room_members m
    set acts_n = case when m.acts_at is null or m.acts_at <= now() - interval '60 seconds' then 1 else m.acts_n + 1 end,
      acts_at = case when m.acts_at is null or m.acts_at <= now() - interval '60 seconds' then now() else m.acts_at end
    where m.room_id = o_id and m.user_id = me and not m.kicked and m.left_at is null
      and (m.acts_at is null or m.acts_at <= now() - interval '60 seconds' or m.acts_n < 60);
    if not found then
      o_error := case when exists (select 1 from public.room_members m where m.room_id = o_id and m.user_id = me and not m.kicked and m.left_at is null) then 'busy' else 'not_member' end;
      o_id := null;
      return;
    end if;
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

-- room_enter_as for the signed-in caller (auth.uid()).
create function public.room_enter(p_code text, p_act boolean default false, out o_id uuid, out o_host uuid, out o_tidied boolean, out o_error text)
  language plpgsql volatile security definer set search_path = ''
  as $$
begin
  select e.o_id, e.o_host, e.o_tidied, e.o_error into o_id, o_host, o_tidied, o_error
  from public.room_enter_as((select auth.uid()), p_code, p_act) e;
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

revoke execute on function public.room_nudge(uuid), public.room_sweep(uuid), public.room_tidy(uuid), public.room_enter(text, boolean),
  public.room_enter_as(uuid, text, boolean), public.room_after(uuid, boolean, text), public.room_ms(timestamptz), public.room_phase(uuid),
  public.room_settle(uuid, integer), public.room_close_round(uuid, integer), public.room_forfeit(uuid, uuid, text)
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

-- Ready again when ready keeps the first ready time (start anyway's clock): a no-op.
create function public.room_ready(p_code text, p_on boolean) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  e record;
begin
  select * into e from public.room_enter(p_code, true);
  if e.o_error is not null then return e.o_error; end if;
  update public.room_members m set ready_at = case when p_on then now() end
  where m.room_id = e.o_id and m.user_id = (select auth.uid()) and (m.ready_at is not null) is distinct from coalesce(p_on, false);
  if not found then return public.room_after(e.o_id, e.o_tidied, 'ok'); end if;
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
  select * into e from public.room_enter(p_code, true);
  if e.o_error is not null then return e.o_error; end if;
  update public.room_members m set watching = coalesce(p_on, false), ready_at = case when p_on then null else m.ready_at end
  where m.room_id = e.o_id and m.user_id = (select auth.uid())
    and (m.watching is distinct from coalesce(p_on, false) or (coalesce(p_on, false) and m.ready_at is not null));
  if not found then return public.room_after(e.o_id, e.o_tidied, 'ok'); end if;
  return public.room_after(e.o_id, true, 'ok');
end;
$$;

-- Host only. A kicked player never rejoins this room; mid-round their roster slot gets a dnf at once.
-- Kicking oneself is 'busy'; a player with no membership row is 'not_member'; a kicked one is a no-op.
create function public.room_kick(p_code text, p_user uuid) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  e record;
begin
  select * into e from public.room_enter(p_code, true);
  if e.o_error is not null then return e.o_error; end if;
  if e.o_host is distinct from (select auth.uid()) then return public.room_after(e.o_id, e.o_tidied, 'not_host'); end if;
  if p_user = e.o_host then return public.room_after(e.o_id, e.o_tidied, 'busy'); end if;
  if not exists (select 1 from public.room_members m where m.room_id = e.o_id and m.user_id = p_user) then
    return public.room_after(e.o_id, e.o_tidied, 'not_member');
  end if;
  update public.room_members m set kicked = true, ready_at = null where m.room_id = e.o_id and m.user_id = p_user and not m.kicked;
  if not found then return public.room_after(e.o_id, e.o_tidied, 'ok'); end if;
  perform public.room_forfeit(e.o_id, p_user, 'kicked');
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
  select * into e from public.room_enter(p_code, true);
  if e.o_error is not null then return e.o_error; end if;
  if e.o_host is distinct from (select auth.uid()) then return public.room_after(e.o_id, e.o_tidied, 'not_host'); end if;
  if not exists (
    select 1 from public.room_members m where m.room_id = e.o_id and m.user_id = p_user and not m.kicked and m.left_at is null
  ) then
    return public.room_after(e.o_id, e.o_tidied, 'not_member');
  end if;
  if p_user = e.o_host then return public.room_after(e.o_id, e.o_tidied, 'ok'); end if;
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
  select * into e from public.room_enter(p_code, true);
  if e.o_error is not null then return e.o_error; end if;
  if e.o_host is distinct from (select auth.uid()) then return public.room_after(e.o_id, e.o_tidied, 'not_host'); end if;
  update public.rooms r set public = coalesce(p_on, false) where r.id = e.o_id and r.public is distinct from coalesce(p_on, false);
  if not found then return public.room_after(e.o_id, e.o_tidied, 'ok'); end if;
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
  select * into e from public.room_enter(p_code, true);
  if e.o_error is not null then return e.o_error; end if;
  if e.o_host is distinct from (select auth.uid()) then return public.room_after(e.o_id, e.o_tidied, 'not_host'); end if;
  update public.rooms r set locked = coalesce(p_on, false) where r.id = e.o_id and r.locked is distinct from coalesce(p_on, false);
  if not found then return public.room_after(e.o_id, e.o_tidied, 'ok'); end if;
  return public.room_after(e.o_id, true, 'ok');
end;
$$;

-- Leaves the room: mid-round the leaver's roster slot gets a dnf at once (a result already in stays); a
-- host's leave hands host on at once, and the last leave closes the room.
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
  perform public.room_forfeit(e.o_id, (select auth.uid()), 'left');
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

-- Host only: the next match (wins and points start again), in the lobby with every ready cleared. In
-- 'over' (rematch) and in 'between' whoever is present (end match; owner, 2026-12-09). Otherwise (the
-- lobby, a round) 'busy'.
create function public.room_new_match(p_code text) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  e record;
  ph text;
begin
  select * into e from public.room_enter(p_code, true);
  if e.o_error is not null then return e.o_error; end if;
  if e.o_host is distinct from (select auth.uid()) then return public.room_after(e.o_id, e.o_tidied, 'not_host'); end if;
  ph := public.room_phase(e.o_id);
  if ph in ('over', 'between') then
    update public.rooms r set match = r.match + 1 where r.id = e.o_id;
    update public.room_members m set ready_at = null where m.room_id = e.o_id;
    return public.room_after(e.o_id, true, 'ok');
  end if;
  return public.room_after(e.o_id, e.o_tidied, 'busy');
end;
$$;

revoke execute on function public.room_seen(text), public.room_ready(text, boolean), public.room_watch(text, boolean),
  public.room_kick(text, uuid), public.room_make_host(text, uuid), public.room_public(text, boolean),
  public.room_lock(text, boolean), public.room_leave(text), public.room_topic_member(text), public.room_new_match(text)
  from public, anon, authenticated, service_role;
grant execute on function public.room_seen(text), public.room_ready(text, boolean), public.room_watch(text, boolean),
  public.room_kick(text, uuid), public.room_make_host(text, uuid), public.room_public(text, boolean),
  public.room_lock(text, boolean), public.room_leave(text), public.room_topic_member(text), public.room_new_match(text)
  to authenticated;

-- Public reads ------------------------------------------------------------------------------------

-- An open room's public facts, { code, settings, players, phase, public, locked }, or null. No member
-- list. players counts current members (watchers included); phase is room_phase's.
create function public.room_peek_of(p_room uuid) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object(
    'code', r.code,
    'settings', r.settings,
    'players', (select count(*) from public.room_members m where m.room_id = r.id and not m.kicked and m.left_at is null),
    'phase', public.room_phase(r.id),
    'public', r.public,
    'locked', r.locked)
  from public.rooms r
  where r.id = p_room and r.closed_at is null
$$;
revoke execute on function public.room_peek_of(uuid) from public, anon, authenticated, service_role;

-- The peek (room_peek_of) of the open room of p_code, or null.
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
  return public.room_peek_of((select r.id from public.rooms r where r.code = upper(p_code) and r.closed_at is null));
end;
$$;

-- The peeks of open rooms that are public, not locked, not full (fewer than ROOM_MAX, 8, current
-- members) and with someone there (a current member seen within HOST_AWAY_MS, 60 s: a page that goes
-- sends no leave, so a room everyone closed would otherwise stay listed until the tidy), newest
-- first; p_limit held to 1..50 (50 when null). A peek's player count is unchanged.
create function public.rooms_public(p_limit integer) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select coalesce(jsonb_agg(x.peek order by x.created_at desc, x.id), '[]'::jsonb)
  from (
    select r.id, r.created_at, public.room_peek_of(r.id) as peek
    from public.rooms r
    cross join lateral (
      select count(*) as n from public.room_members m where m.room_id = r.id and not m.kicked and m.left_at is null
    ) c
    where r.closed_at is null and r.public and not r.locked and c.n < 8
      and exists (
        select 1 from public.room_members m
        where m.room_id = r.id and not m.kicked and m.left_at is null and m.seen_at >= now() - interval '60 seconds'
      )
    order by r.created_at desc, r.id
    limit greatest(1, least(coalesce(p_limit, 50), 50))
  ) x
$$;

revoke execute on function public.room_peek(text), public.rooms_public(integer) from public, anon, authenticated;
grant execute on function public.room_peek(text) to authenticated, service_role;
grant execute on function public.rooms_public(integer) to anon, authenticated, service_role;

-- The member's read --------------------------------------------------------------------------------

-- The room as a member sees it (authenticated, the caller). For a code with no open room: null. For a
-- caller with no membership row in it: room_peek's answer, under room_peek's limit (so this read walks
-- codes no faster than a peek): null, { "error": "too_fast" }, or { "member": false, "kicked": false,
-- "peek": … }. For a kicked or left member: { "member": false, "kicked": bool, "peek": … }. A caller
-- with no profile, or banned: { "error": "banned" }. For a current member it marks them seen, tidies,
-- closes an overdue open round (nudging once if anything changed) and answers
-- { id, code, host, public, locked, settings, match, phase, members, round, results, now }, times as
-- epoch ms: members are the current members in joined order with handle and avatar (avatar_shown);
-- round is the current match's latest round, its seed null unless the caller is on its roster;
-- results are the current match's closed rounds' rows (kicked and left players' too), by round, place,
-- then user_id (uuid order, the JS's `<` on the ids). now is the server's clock.
create function public.room_state(p_code text) returns jsonb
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

-- The server's ------------------------------------------------------------------------------------

-- Makes a room of p_code (upper-cased) with p_user as host and first member: { "id": uuid }, or
-- { "error": 'too_fast' } (ROOMS_MADE_HOUR_MAX, 10, made in the last hour), 'busy' (ROOMS_OPEN_MAX, 40,
-- rooms open), 'have_room' with "code" (p_user is a current member of an open room) or
-- 'taken' (an open room holds the code). First it closes open rooms with no current member seen within
-- MEMBER_STALE_MS (600 s), so rooms everyone abandoned free the cap at once (at most ROOMS_OPEN_MAX rows
-- to look at), locking them in id order and skipping rooms a member call holds (the bulk-close rule
-- above); a room whose round is still before its deadline is never abandoned. Creates are few: one at
-- a time (an advisory lock), so the counts hold.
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
    ) and not exists (
      select 1 from public.room_rounds x where x.room_id = a.id and x.closed_at is null and x.deadline >= now()
    )
    order by a.id
    for update skip locked
  );
  if (select count(*) from public.room_limits l where l.user_id = p_user and l.kind = 'create' and l.at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('error', 'too_fast');
  end if;
  select r.code into mine
  from public.rooms r
  where r.closed_at is null and exists (
    select 1 from public.room_members m where m.room_id = r.id and m.user_id = p_user and not m.kicked and m.left_at is null
  )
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

-- Sets the settings of p_code's room (resolved and checked by the server, which alone can decode a
-- custom code): 'ok', or 'not_found' (no open room, or p_user is no current member of it, so a
-- stranger learns nothing about a code), 'not_host' (a member who is not the host), 'busy'
-- (not in the lobby: a round, between rounds, or a finished match before its rematch). Clears every
-- ready and nudges; the same settings as stored change nothing (no write, no nudge). p_user is marked seen and the room tidied first, as in a member call,
-- and the call counts in the member's write window (busy past it, nothing written).
create function public.room_settings(p_user uuid, p_code text, p_settings jsonb) returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  e record;
begin
  select * into e from public.room_enter_as(p_user, p_code, true);
  if e.o_error = 'not_member' then return 'not_found'; end if;
  if e.o_error is not null then return e.o_error; end if;
  if e.o_host is distinct from p_user then return public.room_after(e.o_id, e.o_tidied, 'not_host'); end if;
  if public.room_phase(e.o_id) <> 'lobby' then return public.room_after(e.o_id, e.o_tidied, 'busy'); end if;
  -- the same settings: nothing changes, ready stays
  if exists (select 1 from public.rooms r where r.id = e.o_id and r.settings = p_settings) then
    return public.room_after(e.o_id, e.o_tidied, 'ok');
  end if;
  update public.rooms r set settings = p_settings where r.id = e.o_id;
  update public.room_members m set ready_at = null where m.room_id = e.o_id;
  return public.room_after(e.o_id, true, 'ok');
end;
$$;

-- Starts a round of p_code's room with seed p_seed: { "round": n, "go_at": ms } or { "error": … }, in
-- this order: 'banned' (p_user has no profile or is banned; the route has refused them already),
-- 'not_found' (also for a non-member: a stranger learns nothing about a code), 'not_host' (a member
-- who is not the host), 'too_fast' (ROOM_STARTS_HOUR_MAX, 120, rounds started in the last hour; counted
-- under the room lock, a round written records one), 'busy' (a round is open; an overdue one is closed
-- first), 'over' (the match is over: rematch first), then the roster rule. The roster is the present
-- (seen within PRESENT_MS, 45 s) non-watching current members, in joined order. In the lobby: without
-- p_force fewer than 2 is 'need_2' and an unready one is 'not_ready'; with p_force the ready ones must
-- number 2 or more and the second-earliest ready_at be START_ANYWAY_MS (15 s) old ('not_ready'), and
-- the roster is the ready ones. Between rounds there is no ready step: fewer than 2 is 'need_2'. The
-- round: the next number of the room, the current match, settings' config and twist, go_at = now +
-- ROUND_LEAD_MS (5 s), deadline = go_at + config's durationMs + ROUND_GRACE_MS (20 s). Clears every
-- ready and nudges once.
create function public.room_start(p_user uuid, p_code text, p_seed bigint, p_force boolean) returns jsonb
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  e record;
  changed boolean;
  open_n integer;
  ph text;
  roster uuid[];
  second timestamptz;
  r public.rooms;
  n integer;
  go timestamptz;
begin
  select * into e from public.room_enter_as(p_user, p_code);
  if e.o_error = 'not_member' then return jsonb_build_object('error', 'not_found'); end if;
  if e.o_error is not null then return jsonb_build_object('error', e.o_error); end if;
  changed := e.o_tidied;
  if e.o_host is distinct from p_user then
    perform public.room_after(e.o_id, changed, 'not_host');
    return jsonb_build_object('error', 'not_host');
  end if;
  if (select count(*) from public.room_limits l where l.user_id = p_user and l.kind = 'start' and l.at > now() - interval '1 hour') >= 120 then
    perform public.room_after(e.o_id, changed, 'too_fast');
    return jsonb_build_object('error', 'too_fast');
  end if;
  select x.round into open_n from public.room_rounds x where x.room_id = e.o_id and x.closed_at is null;
  if open_n is not null and public.room_settle(e.o_id, open_n) then
    changed := true;
    open_n := null;
  end if;
  if open_n is not null then
    perform public.room_after(e.o_id, changed, 'busy');
    return jsonb_build_object('error', 'busy');
  end if;
  ph := public.room_phase(e.o_id);
  if ph = 'over' then
    perform public.room_after(e.o_id, changed, 'over');
    return jsonb_build_object('error', 'over');
  end if;

  if ph = 'lobby' and coalesce(p_force, false) then
    select array_agg(m.user_id order by m.joined_at, m.user_id) into roster
    from public.room_members m
    where m.room_id = e.o_id and not m.kicked and m.left_at is null and not m.watching
      and m.seen_at >= now() - interval '45 seconds' and m.ready_at is not null;
    select m.ready_at into second
    from public.room_members m
    where m.room_id = e.o_id and not m.kicked and m.left_at is null and not m.watching
      and m.seen_at >= now() - interval '45 seconds' and m.ready_at is not null
    order by m.ready_at offset 1 limit 1;
    if coalesce(cardinality(roster), 0) < 2 or second > now() - interval '15 seconds' then
      perform public.room_after(e.o_id, changed, 'not_ready');
      return jsonb_build_object('error', 'not_ready');
    end if;
  else
    select array_agg(m.user_id order by m.joined_at, m.user_id) into roster
    from public.room_members m
    where m.room_id = e.o_id and not m.kicked and m.left_at is null and not m.watching
      and m.seen_at >= now() - interval '45 seconds';
    if coalesce(cardinality(roster), 0) < 2 then
      perform public.room_after(e.o_id, changed, 'need_2');
      return jsonb_build_object('error', 'need_2');
    end if;
    if ph = 'lobby' and exists (
      select 1 from public.room_members m where m.room_id = e.o_id and m.user_id = any(roster) and m.ready_at is null
    ) then
      perform public.room_after(e.o_id, changed, 'not_ready');
      return jsonb_build_object('error', 'not_ready');
    end if;
  end if;

  select * into r from public.rooms x where x.id = e.o_id;
  select coalesce(max(x.round), 0) + 1 into n from public.room_rounds x where x.room_id = e.o_id;
  go := now() + interval '5 seconds';
  insert into public.room_rounds (room_id, round, match, config, seed, twist, go_at, deadline, roster)
  values (e.o_id, n, r.match, r.settings->'config', p_seed, r.settings->>'twist', go,
    go + ((r.settings->'config'->>'durationMs')::integer * interval '1 millisecond') + interval '20 seconds', roster);
  update public.room_members m set ready_at = null where m.room_id = e.o_id;
  insert into public.room_limits (user_id, kind) values (p_user, 'start');
  perform public.room_after(e.o_id, true, 'ok');
  return jsonb_build_object('round', n, 'go_at', public.room_ms(go));
end;
$$;

-- The latest round of p_code's open room, for p_user who is a current member of it (marked seen):
-- { room_id, round, config, seed, go_at, deadline, roster, closed, mine, claim, now } with times as epoch
-- ms, mine being p_user's stored status for that round ('ok', 'void', 'dnf') or null, now the database's
-- clock; else null. An overdue open round is closed first (and nudged). Membership is proven with a plain
-- select before the room's row lock. p_claim (the round the caller will replay; null for none, as for a
-- forfeit) asks a replay claim on the caller's slot, under the lock: claim is 'ok' (taken), 'pending' (a
-- claim younger than ROOM_REPLAY_CLAIM_MS, 10 s, holds the slot), 'too_fast' (ROOM_REPLAYS_SLOT_MAX, 6,
-- for the slot, or ROOM_REPLAYS_HOUR_MAX, 300, in the last hour), or null when none was asked or the slot
-- cannot be replayed (another round than the latest, a closed round, a stored result, not on the roster).
create function public.room_round(p_user uuid, p_code text, p_claim integer default null) returns jsonb
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  rid uuid;
  rr public.room_rounds;
  mine text;
  claim text;
begin
  select r.id into rid from public.rooms r where r.code = upper(p_code) and r.closed_at is null;
  if rid is null then return null; end if;
  if not exists (select 1 from public.room_members m where m.room_id = rid and m.user_id = p_user and not m.kicked and m.left_at is null) then
    return null;
  end if;
  select r.id into rid from public.rooms r where r.id = rid and r.closed_at is null for update;
  if rid is null then return null; end if;
  update public.room_members m set seen_at = now()
  where m.room_id = rid and m.user_id = p_user and not m.kicked and m.left_at is null;
  if not found then return null; end if;
  select * into rr from public.room_rounds x where x.room_id = rid order by x.round desc limit 1;
  if not found then return null; end if;
  if rr.closed_at is null and now() > rr.deadline and public.room_settle(rid, rr.round) then
    perform public.room_nudge(rid);
    select * into rr from public.room_rounds x where x.room_id = rid and x.round = rr.round;
  end if;
  select y.status into mine from public.room_results y where y.room_id = rid and y.round = rr.round and y.user_id = p_user;
  if p_claim is not null and p_claim = rr.round and rr.closed_at is null and mine is null and p_user = any(rr.roster) then
    if exists (
      select 1 from public.room_limits l
      where l.user_id = p_user and l.kind = 'replay' and l.room_id = rid and l.round = rr.round and l.at > now() - interval '10 seconds'
    ) then
      claim := 'pending';
    elsif (select count(*) from public.room_limits l where l.user_id = p_user and l.kind = 'replay' and l.room_id = rid and l.round = rr.round) >= 6
      or (select count(*) from public.room_limits l where l.user_id = p_user and l.kind = 'replay' and l.at > now() - interval '1 hour') >= 300 then
      claim := 'too_fast';
    else
      insert into public.room_limits (user_id, kind, room_id, round) values (p_user, 'replay', rid, rr.round);
      claim := 'ok';
    end if;
  end if;
  return jsonb_build_object(
    'room_id', rid,
    'round', rr.round,
    'config', rr.config,
    'seed', rr.seed,
    'go_at', public.room_ms(rr.go_at),
    'deadline', public.room_ms(rr.deadline),
    'roster', to_jsonb(rr.roster),
    'closed', rr.closed_at is not null,
    'mine', mine,
    'claim', claim,
    'now', public.room_ms(clock_timestamp()));
end;
$$;

-- Writes p_user's result of round p_round of room p_room, once: p_result's status ('ok', 'void',
-- 'dnf'), reason, score, hits, shots and accuracy (numbers absent are 0). Answers { "fresh": bool,
-- "result": the stored row's status, reason, score, hits, shots, accuracy } (fresh false: the result
-- already stored, which a retry gets), or { "error": "no_round" } (no such round, or p_user not on its
-- roster; proven with a plain select before the room's row lock). p_user is marked seen. Then the lazy
-- close (one nudge when it closes the round).
create function public.room_submit(p_user uuid, p_room uuid, p_round integer, p_result jsonb) returns jsonb
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  rr public.room_rounds;
  y public.room_results;
  wrote integer := 0;
begin
  select * into rr from public.room_rounds x where x.room_id = p_room and x.round = p_round;
  if not found or not (p_user = any(rr.roster)) then return jsonb_build_object('error', 'no_round'); end if;
  perform 1 from public.rooms r where r.id = p_room for update;
  if not found then return jsonb_build_object('error', 'no_round'); end if;
  select * into rr from public.room_rounds x where x.room_id = p_room and x.round = p_round for update;
  if not found or not (p_user = any(rr.roster)) then return jsonb_build_object('error', 'no_round'); end if;
  if rr.closed_at is null then
    insert into public.room_results (room_id, round, user_id, status, reason, score, hits, shots, accuracy)
    values (p_room, p_round, p_user, p_result->>'status', p_result->>'reason',
      coalesce((p_result->>'score')::double precision, 0), coalesce((p_result->>'hits')::integer, 0),
      coalesce((p_result->>'shots')::integer, 0), coalesce((p_result->>'accuracy')::double precision, 0))
    on conflict do nothing;
    get diagnostics wrote = row_count;
  end if;
  select * into y from public.room_results z where z.room_id = p_room and z.round = p_round and z.user_id = p_user;
  if not found then return jsonb_build_object('error', 'no_round'); end if;
  update public.room_members m set seen_at = now()
  where m.room_id = p_room and m.user_id = p_user and not m.kicked and m.left_at is null;
  if wrote > 0 then
    update public.rooms r set touched_at = now() where r.id = p_room;
  end if;
  if public.room_settle(p_room, p_round) then
    perform public.room_nudge(p_room);
  end if;
  return jsonb_build_object('fresh', wrote > 0, 'result', jsonb_build_object(
    'status', y.status, 'reason', y.reason, 'score', y.score, 'hits', y.hits, 'shots', y.shots, 'accuracy', y.accuracy));
end;
$$;

-- The daily cron's: closes open rooms untouched for ROOM_IDLE_MS (6 h), then deletes rooms closed for
-- ROOM_KEEP_MS (24 h), their members, rounds and results with them, each in id order skipping rooms a
-- call holds (the bulk-close rule above); prunes room_limits rows older than an hour (the limits look
-- back an hour). Answers { "closed": n, "deleted": n }.
create function public.rooms_cleanup() returns jsonb
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  closed integer;
  deleted integer;
begin
  update public.rooms r set closed_at = now()
  where r.id in (
    select a.id from public.rooms a
    where a.closed_at is null and a.touched_at < now() - interval '21600 seconds'
    order by a.id
    for update skip locked
  );
  get diagnostics closed = row_count;
  delete from public.rooms r
  where r.id in (
    select a.id from public.rooms a
    where a.closed_at < now() - interval '86400 seconds'
    order by a.id
    for update skip locked
  );
  get diagnostics deleted = row_count;
  delete from public.room_limits l where l.at < now() - interval '1 hour';
  return jsonb_build_object('closed', closed, 'deleted', deleted);
end;
$$;

revoke execute on function public.room_create(uuid, text, jsonb), public.room_join(uuid, text),
  public.room_settings(uuid, text, jsonb), public.room_start(uuid, text, bigint, boolean), public.room_round(uuid, text, integer),
  public.room_submit(uuid, uuid, integer, jsonb), public.rooms_cleanup()
  from public, anon, authenticated;
grant execute on function public.room_create(uuid, text, jsonb), public.room_join(uuid, text),
  public.room_settings(uuid, text, jsonb), public.room_start(uuid, text, bigint, boolean), public.room_round(uuid, text, integer),
  public.room_submit(uuid, uuid, integer, jsonb), public.rooms_cleanup()
  to service_role;

-- Channel policies --------------------------------------------------------------------------------

create policy rooms_receive on realtime.messages for select to authenticated
  using (realtime.messages.extension in ('broadcast', 'presence') and public.room_topic_member((select realtime.topic())));
create policy rooms_send on realtime.messages for insert to authenticated
  with check (realtime.messages.extension in ('broadcast', 'presence') and public.room_topic_member((select realtime.topic())));

reset lock_timeout;
