-- aimver arcade: the attacks of an arcade round, and the standing that ranks a knockout round.
--
-- public.room_attacks holds one row per attack a player sent in a round: the round (room_id, round),
-- the sender and the target (from_id, to_id), the sender's seq (rising per sender per round; a gap is
-- allowed, since an insert that failed leaves one), the kind (one of the seven of ATTACK_KINDS,
-- src/sim/arcade/types.ts), the level (1 to 4), sent_ms (the sender's run time when the sim sent it)
-- and created_at (the server's clock at the insert). seq stays in 1..1023 and sent_ms in 0..2000000,
-- the bounds an AVL2 log's incoming event holds (SEQ_MAX and SENT_MS_MAX, src/sim/log.ts). A row goes
-- with its round (and the round with its room, ROOM_KEEP_MS after the room closes) and with either
-- player's account. Clients have nothing on the table: RLS is on, every grant is revoked and there are
-- no policies, as for every rooms table. Members read their rows through room_arcade.
--
-- room_attack (authenticated; the caller is auth.uid()) is the only way a row is written. It answers
-- 'ok' or the first refusal, in this order:
--   0. 'banned': the caller's profile is banned (every member call of 20261204000022_rooms.sql answers
--      a banned caller first; a caller with no profile, whose account is gone, is 1's);
--   1. 'not_found': no such round, a round that is no arcade round (its config's 'arcade' is not an
--      object: a classic round, which takes no attacks), or the caller is not on its roster (or has no
--      account any more);
--   2. 'closed': the round is closed, or now() is before go_at or past go_at + its config's durationMs;
--   3. 'done': the caller has a result for the round;
--   4. 'judging': the caller holds a replay claim on the round younger than ROOM_REPLAY_CLAIM_MS (10 s,
--      room_round's window), so no row lands while the judge reads the caller's rows (see Locks);
--   5. 'bad_target': the target is not on the roster, is the caller, has a result, or has no account;
--   6. 'bad_seq': the seq is not above the caller's highest this round, or is past 1023;
--   7. 'bad_time': sent_ms is more than 3000 off the server's run time (room_ms(now()) - room_ms(go_at)),
--      or out of 0..2000000, or the kind or the level is not one of the table's;
--   8. 'too_fast': the caller sent 3 in the last second or ARCADE_SENDS_MAX (120, src/rooms/constants.ts)
--      this round, or the target received 2 in the last second from anyone.
-- A null argument answers the first of these that it fails. The call never raises: every value the
-- table checks is checked first, and an account deleted between the checks and the insert answers as
-- 1 or 5. It is no member write: it counts toward no ROOM_ACTS_MAX window, marks nobody seen and sends
-- no nudge. On 'ok' it sends an 'attack' broadcast { to, from, seq } on the room's channel
-- (room:<room uuid>), inside an exception handler as room_nudge does, which only wakes the target to
-- fetch its rows.
--
-- Locks: room_attack proves the caller is on the roster with a plain select, so a stranger's call
-- locks nothing; then it locks the round's row `for update`, as room_settle does, and runs every check
-- under that lock. Two attacks on one round so run one after the other, and the second sees the first's
-- row: no two calls pass a limit or the rising seq together. A result written for the round (a submit,
-- a forfeit's dnf) takes a key share on the round's row through its foreign key, which `for update`
-- waits for (and the other way round), so the 'done' and 'bad_target' checks see every result written
-- before them. room_attack takes no other row lock before the round's, so it never waits on a room
-- lock while holding one. It can still close a three-way cycle with an account deletion and a submit:
-- room_attack holds the round's row and its insert's foreign keys wait on a player's auth.users row;
-- that player's deletion holds the row and its cascade (rooms.host, set null) waits on the rooms row
-- they host; room_submit holds that rooms row and waits on the round's. Postgres finds the cycle and
-- aborts one of the three: at worst a send is dropped (the client never retries a post) or a submit
-- fails and is retried, the same class of rare abort as 20261204000022_rooms.sql's.
--
-- The replay claim and the 'judging' check: room_round (replaced below, its 000022 body with one
-- change) takes the round's row `for update` too when a claim is asked for the latest open round,
-- after the room's row as before and before it reads the caller's result or checks and writes the
-- claim. So the claim and room_attack's check run one after the other on that row lock, and the
-- judge, which reads the round's rows (room_arcade_of) only after room_round has answered 'ok', sees
-- every row of the caller's: an attack that took the lock first committed before the claim, so the
-- read sees its row; one that waited for the claim checks after it commits (read committed: each
-- statement sees what committed before it) and answers 'judging'. Without the round lock the two met
-- on no lock, and an attack that checked just before the claim committed could commit after the read,
-- unseen by the sender check (src/account/arcadeVerdict.ts). A call asking no claim (a forfeit, a
-- plain read) takes no round lock for it; the lazy close of an overdue round (room_settle) locks the
-- round's row as it always has.
--
-- room_arcade (authenticated) is the target's read: { attacks: [{ from, seq, kind, level, sentMs, atMs
-- }], out: [uuid] }, the rows aimed at the caller in created_at order, atMs being room_ms(created_at) -
-- room_ms(go_at), and out the roster players with a result for the round (any status), in roster
-- order. A caller off the roster, or any caller on a classic round, gets { error: 'not_found' }.
-- room_arcade_of (service role) is the judge's read of the whole round: { attacks: [{ from, to, seq,
-- kind, level, sentMs, atMs }], results: [{ user, status, standing }] }.
--
-- Standing: room_results.standing (double precision, null or finite). room_submit stores p_result's
-- 'standing' when it is a JSON number a double holds, else null (never an error). room_settle ranks ok
-- rows by coalesce(standing, score) desc, then score desc; equal pairs share a place (rank()). A
-- knockout's standing is STANDING_ALIVE plus health in hundredths for a survivor, else the time of the
-- knockout (src/sim/arcade/layer.ts), so a survivor ranks above every knocked-out player and a later
-- knockout above an earlier one; a score race and a classic round store none and rank by score as
-- before. src/rooms/score.ts (placeRound) is the same rule; PLACE_STANDING_CASES hold the two equal
-- (supabase/tests/arcade.test.ts).
--
-- An app deployed before this migration keeps working on it: it adds a table, a nullable column and
-- functions under new names; room_submit keeps its signature and answer (a submit without 'standing'
-- stores null), room_settle places every round without a standing exactly as before, and room_round
-- keeps its signature and answer (a claim now also waits for the round's row lock). The new
-- column's check reads room_results under a short ACCESS EXCLUSIVE lock, and the foreign keys take a
-- short SHARE ROW EXCLUSIVE lock on auth.users and room_rounds; a lock it cannot get in 5 s fails the
-- migration (lock_timeout) rather than hold rooms or sign-ups queued behind it.

set lock_timeout = '5s';

-- The table ---------------------------------------------------------------------------------------

create table public.room_attacks (
  room_id uuid not null,
  round integer not null,
  from_id uuid not null references auth.users on delete cascade,
  to_id uuid not null references auth.users on delete cascade,
  seq integer not null check (seq between 1 and 1023),
  kind text not null check (kind in ('tiny', 'shrink', 'drift', 'rush', 'mirror', 'blackout', 'fog')),
  level integer not null check (level between 1 and 4),
  sent_ms integer not null check (sent_ms between 0 and 2000000),
  created_at timestamptz not null default now(),
  primary key (room_id, round, from_id, seq),
  foreign key (room_id, round) references public.room_rounds on delete cascade
);
-- room_arcade's read and the per-target limit
create index room_attacks_to on public.room_attacks (room_id, round, to_id, created_at);
-- an account's deletion: its rows go by from_id and to_id (on delete cascade), found without a scan
create index room_attacks_from_id on public.room_attacks (from_id);
create index room_attacks_to_id on public.room_attacks (to_id);

-- Server only: no client rights and no policies.
alter table public.room_attacks enable row level security;
revoke all on public.room_attacks from anon, authenticated;

-- A knockout round's standing (null elsewhere): finite when set.
alter table public.room_results
  add column standing double precision check (standing <> 'NaN' and standing not in ('Infinity', '-Infinity'));

-- The member calls --------------------------------------------------------------------------------

-- An attack from the caller to p_to in round p_round of room p_room: 'ok' or the first refusal (the
-- header's order and locks).
create function public.room_attack(p_room uuid, p_round integer, p_to uuid, p_seq integer, p_kind text, p_level integer, p_sent_ms integer)
  returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  me uuid := (select auth.uid());
  rr public.room_rounds;
  dur integer;
begin
  -- 0. a banned caller, first, as every member call
  if exists (select 1 from public.profiles p where p.id = me and p.banned) then
    return 'banned';
  end if;

  -- 1. an arcade round and on its roster, proven before the lock; then the round's row lock, and every
  -- check under it
  select * into rr from public.room_rounds x where x.room_id = p_room and x.round = p_round;
  if not found or jsonb_typeof(rr.config->'arcade') is distinct from 'object'
    or me is null or not coalesce(me = any(rr.roster), false) then
    return 'not_found';
  end if;
  select * into rr from public.room_rounds x where x.room_id = p_room and x.round = p_round for update;
  if not found or not exists (select 1 from auth.users a where a.id = me) then return 'not_found'; end if;

  -- 2. open from go to go + durationMs (a round's config always has it; a malformed one is closed)
  dur := case when rr.config->>'durationMs' ~ '^[0-9]{1,9}$' then (rr.config->>'durationMs')::integer end;
  if rr.closed_at is not null or dur is null or now() < rr.go_at or now() > rr.go_at + dur * interval '1 millisecond' then
    return 'closed';
  end if;

  -- 3.
  if exists (select 1 from public.room_results y where y.room_id = p_room and y.round = p_round and y.user_id = me) then
    return 'done';
  end if;

  -- 4. a replay claim younger than ROOM_REPLAY_CLAIM_MS (room_round's window)
  if exists (
    select 1 from public.room_limits l
    where l.user_id = me and l.kind = 'replay' and l.room_id = p_room and l.round = p_round and l.at > now() - interval '10 seconds'
  ) then
    return 'judging';
  end if;

  -- 5.
  if p_to is null or p_to = me or not coalesce(p_to = any(rr.roster), false)
    or not exists (select 1 from auth.users a where a.id = p_to)
    or exists (select 1 from public.room_results y where y.room_id = p_room and y.round = p_round and y.user_id = p_to) then
    return 'bad_target';
  end if;

  -- 6. rising per sender, gaps allowed; at most 1023 (the table's bound)
  if p_seq is null or p_seq > 1023 or p_seq <= coalesce((
    select max(k.seq) from public.room_attacks k where k.room_id = p_room and k.round = p_round and k.from_id = me
  ), 0) then
    return 'bad_seq';
  end if;

  -- 7. within 3000 ms of the server's run time, in 0..2000000 (the table's bound); the kind and level
  if p_sent_ms is null or p_sent_ms < 0 or p_sent_ms > 2000000
    or abs(p_sent_ms - (public.room_ms(now()) - public.room_ms(rr.go_at))) > 3000
    or p_kind is null or p_kind not in ('tiny', 'shrink', 'drift', 'rush', 'mirror', 'blackout', 'fog')
    or p_level is null or p_level not between 1 and 4 then
    return 'bad_time';
  end if;

  -- 8. 3 a second and ARCADE_SENDS_MAX (120, src/rooms/constants.ts) a round per sender; 2 a second per target
  if (select count(*) from public.room_attacks k
      where k.room_id = p_room and k.round = p_round and k.from_id = me and k.created_at > now() - interval '1 second') >= 3
    or (select count(*) from public.room_attacks k where k.room_id = p_room and k.round = p_round and k.from_id = me) >= 120
    or (select count(*) from public.room_attacks k
      where k.room_id = p_room and k.round = p_round and k.to_id = p_to and k.created_at > now() - interval '1 second') >= 2 then
    return 'too_fast';
  end if;

  begin
    insert into public.room_attacks (room_id, round, from_id, to_id, seq, kind, level, sent_ms)
    values (p_room, p_round, me, p_to, p_seq, p_kind, p_level, p_sent_ms);
  exception
    -- an account deleted since the checks (its rows go with it)
    when foreign_key_violation then
      return case when exists (select 1 from auth.users a where a.id = me) then 'bad_target' else 'not_found' end;
    -- not reached under the lock at read committed; never an error all the same
    when unique_violation then
      return 'bad_seq';
  end;

  begin
    perform realtime.send(jsonb_build_object('to', p_to, 'from', me, 'seq', p_seq), 'attack', 'room:' || p_room::text, true);
  exception when others then
    null; -- a failed send never fails the write (room_nudge's rule); the target's poll finds the row
  end;
  return 'ok';
end;
$$;

-- The rows of round p_round of room p_room aimed at the caller, and the roster players out; an arcade
-- round only (the header).
create function public.room_arcade(p_room uuid, p_round integer) returns jsonb
  language plpgsql stable security definer set search_path = ''
  as $$
declare
  me uuid := (select auth.uid());
  rr public.room_rounds;
begin
  select * into rr from public.room_rounds x where x.room_id = p_room and x.round = p_round;
  if not found or jsonb_typeof(rr.config->'arcade') is distinct from 'object'
    or me is null or not coalesce(me = any(rr.roster), false) then
    return jsonb_build_object('error', 'not_found');
  end if;
  return jsonb_build_object(
    'attacks', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'from', k.from_id,
          'seq', k.seq,
          'kind', k.kind,
          'level', k.level,
          'sentMs', k.sent_ms,
          'atMs', public.room_ms(k.created_at) - public.room_ms(rr.go_at))
        order by k.created_at, k.from_id, k.seq), '[]'::jsonb)
      from public.room_attacks k
      where k.room_id = p_room and k.round = p_round and k.to_id = me),
    'out', (
      select coalesce(jsonb_agg(u.id order by u.n), '[]'::jsonb)
      from unnest(rr.roster) with ordinality u(id, n)
      where exists (select 1 from public.room_results y where y.room_id = p_room and y.round = p_round and y.user_id = u.id)));
end;
$$;

revoke execute on function public.room_attack(uuid, integer, uuid, integer, text, integer, integer), public.room_arcade(uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.room_attack(uuid, integer, uuid, integer, text, integer, integer), public.room_arcade(uuid, integer)
  to authenticated;

-- The server's read -------------------------------------------------------------------------------

-- Every row and result of round p_round of room p_room, for the judge (the header); empty lists for no
-- such round.
create function public.room_arcade_of(p_room uuid, p_round integer) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object(
    'attacks', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'from', k.from_id,
          'to', k.to_id,
          'seq', k.seq,
          'kind', k.kind,
          'level', k.level,
          'sentMs', k.sent_ms,
          'atMs', public.room_ms(k.created_at) - public.room_ms(x.go_at))
        order by k.created_at, k.from_id, k.seq), '[]'::jsonb)
      from public.room_attacks k
      join public.room_rounds x on x.room_id = k.room_id and x.round = k.round
      where k.room_id = p_room and k.round = p_round),
    'results', (
      select coalesce(jsonb_agg(jsonb_build_object('user', y.user_id, 'status', y.status, 'standing', y.standing) order by y.user_id), '[]'::jsonb)
      from public.room_results y
      where y.room_id = p_room and y.round = p_round))
$$;

revoke execute on function public.room_arcade_of(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.room_arcade_of(uuid, integer) to service_role;

-- Standing in the close and the submit (20261204000022_rooms.sql's, changed only there) -------------

-- The lazy close's work, without the nudge: closes round p_round when it is open and every roster
-- player with an account has a result, or its deadline has passed; writes the missing players' dnf,
-- the places and points (the rule of 000022, ok rows ranked by coalesce(standing, score) then score),
-- closed_at and touched_at. True when it closed the round. Callers hold the room row's lock; it locks
-- the round row.
create or replace function public.room_settle(p_room uuid, p_round integer) returns boolean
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
      case when z.status = 'ok' then (rank() over (order by (z.status = 'ok') desc, coalesce(z.standing, z.score) desc, z.score desc))::integer
        else (count(*) filter (where z.status = 'ok') over ())::integer + 1 end as place
    from public.room_results z where z.room_id = p_room and z.round = p_round
  ) p
  where y.room_id = p_room and y.round = p_round and y.user_id = p.user_id;
  update public.room_rounds x set closed_at = now() where x.room_id = p_room and x.round = p_round;
  update public.rooms r set touched_at = now() where r.id = p_room;
  return true;
end;
$$;

revoke execute on function public.room_settle(uuid, integer) from public, anon, authenticated, service_role;

-- Writes p_user's result of round p_round of room p_room, once: p_result's status ('ok', 'void',
-- 'dnf'), reason, score, hits, shots and accuracy (numbers absent are 0), and standing (null when
-- absent, or not a JSON number a double holds). Answers { "fresh": bool, "result": the stored row's
-- status, reason, score, hits, shots, accuracy } (fresh false: the result already stored, which a
-- retry gets), or { "error": "no_round" } (no such round, or p_user not on its roster; proven with a
-- plain select before the room's row lock). p_user is marked seen. Then the lazy close (one nudge when
-- it closes the round).
create or replace function public.room_submit(p_user uuid, p_room uuid, p_round integer, p_result jsonb) returns jsonb
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  rr public.room_rounds;
  y public.room_results;
  wrote integer := 0;
  stand double precision;
begin
  select * into rr from public.room_rounds x where x.room_id = p_room and x.round = p_round;
  if not found or not (p_user = any(rr.roster)) then return jsonb_build_object('error', 'no_round'); end if;
  perform 1 from public.rooms r where r.id = p_room for update;
  if not found then return jsonb_build_object('error', 'no_round'); end if;
  select * into rr from public.room_rounds x where x.room_id = p_room and x.round = p_round for update;
  if not found or not (p_user = any(rr.roster)) then return jsonb_build_object('error', 'no_round'); end if;
  -- a JSON number is never NaN or infinite; one past a double's range is null, as anything else not a number
  if jsonb_typeof(p_result->'standing') = 'number' then
    begin
      stand := (p_result->>'standing')::double precision;
    exception when others then
      stand := null;
    end;
    if stand in ('NaN', 'Infinity', '-Infinity') then
      stand := null;
    end if;
  end if;
  if rr.closed_at is null then
    insert into public.room_results (room_id, round, user_id, status, reason, score, hits, shots, accuracy, standing)
    values (p_room, p_round, p_user, p_result->>'status', p_result->>'reason',
      coalesce((p_result->>'score')::double precision, 0), coalesce((p_result->>'hits')::integer, 0),
      coalesce((p_result->>'shots')::integer, 0), coalesce((p_result->>'accuracy')::double precision, 0), stand)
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

revoke execute on function public.room_submit(uuid, uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.room_submit(uuid, uuid, integer, jsonb) to service_role;

-- The replay claim under the round's lock (20261204000022_rooms.sql's room_round) -----------------

-- The latest round of p_code's open room, for p_user who is a current member of it (marked seen):
-- { room_id, round, config, seed, go_at, deadline, roster, closed, mine, claim, now } with times as epoch
-- ms, mine being p_user's stored status for that round ('ok', 'void', 'dnf') or null, now the database's
-- clock; else null. An overdue open round is closed first (and nudged). Membership is proven with a plain
-- select before the room's row lock. p_claim (the round the caller will replay; null for none, as for a
-- forfeit) asks a replay claim on the caller's slot, under the lock: claim is 'ok' (taken), 'pending' (a
-- claim younger than ROOM_REPLAY_CLAIM_MS, 10 s, holds the slot), 'too_fast' (ROOM_REPLAYS_SLOT_MAX, 6,
-- for the slot, or ROOM_REPLAYS_HOUR_MAX, 300, in the last hour), or null when none was asked or the slot
-- cannot be replayed (another round than the latest, a closed round, a stored result, not on the roster).
-- A claim asked for the latest open round also takes the round's row lock (`for update`, after the
-- room's) before the caller's result is read and the claim checked or written, so a claim and
-- room_attack's 'judging' check never interleave (the header's Locks).
create or replace function public.room_round(p_user uuid, p_code text, p_claim integer default null) returns jsonb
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
  -- the one change from 000022: a claim's round row lock, after the room's, before any check of the claim
  if p_claim is not null and p_claim = rr.round and rr.closed_at is null then
    select * into rr from public.room_rounds x where x.room_id = rid and x.round = rr.round for update;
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

revoke execute on function public.room_round(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.room_round(uuid, text, integer) to service_role;

reset lock_timeout;
