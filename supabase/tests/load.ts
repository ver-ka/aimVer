// A fake backend's state as table rows, so the database's reads can be compared with the fake's.

import { revoked } from '../../src/account/fake/badges';
import type { FakeState } from '../../src/account/fake/state';
import type { Db } from './harness';

const SWITCHING = new Set(['switchtrack', 'switchflick']);

/** `state` without the runs of the switching drills, and the awards that rest on them. */
export function withoutSwitching(state: FakeState): FakeState {
  const gone = new Set(state.runs.filter((r) => SWITCHING.has(r.summary.drill)).map((r) => r.summary.id));
  return {
    ...state,
    runs: state.runs.filter((r) => !gone.has(r.summary.id)),
    badges: state.badges?.filter((b) => !b.runs.some((r) => gone.has(r.runId))),
  };
}

/**
 * Users, profiles, runs, docs and daily verdicts (daily_runs) of `state` into the tables, as the superuser, plus a row in
 * storage.objects for each stored log (bucket `logs`). Triggers are off while it loads
 * (session_replication_role = replica), so `updated_at` keeps the fake's value and no quota or
 * handle check runs; the tables' own checks still do. Daily verdicts load only where daily_runs
 * exists (a database migrated through 000021); rooms (rooms, room_members, room_rounds, room_results
 * and room_limits, the fake's times in ms as timestamptz) only where rooms exists (000022).
 *
 * From 20261204000020_badges.sql on (public.badges exists), also each profile's badge pick and the
 * fake's awards (badges and badge_runs, `at` as it is) as the revoke triggers leave them (revoked: a
 * run-bound badge without its hidden runs, a banned player's run-bound ones gone, their other badges
 * kept). Before it, neither: the tables and the column are not there yet.
 *
 * From 20261204000024_supporter.sql on (profiles.name_colour exists), also each profile's supporter_until,
 * supporter_months and name_colour as the fake holds them (no grant rows: the reads take the cached columns).
 */
export async function loadState(db: Db, full: FakeState): Promise<void> {
  // A database before 20261204000027_switching.sql refuses the switching drills (runs_drill_check), so it
  // loads the world without their runs and without the awards on them, as it stood before those drills.
  const [{ takes }] = await db.sql<{ takes: boolean }>(
    `select coalesce(bool_or(pg_get_constraintdef(oid) like '%switchtrack%'), false) as takes from pg_constraint where conrelid = 'public.runs'::regclass and contype = 'c'`,
  );
  const state: FakeState = takes ? full : withoutSwitching(full);
  const users = state.users.map((u) => ({ id: u.id }));
  const profiles = state.profiles.map((p) => ({
    id: p.id,
    handle: p.handle,
    avatar_url: p.avatarUrl,
    bio: p.bio,
    country: p.country,
    socials: p.socials,
    setup: p.setup,
    finder: p.finder,
    show_setup: p.showSetup,
    show_finder: p.showFinder,
    handle_changed_at: p.handleChangedAt,
    banned: p.banned,
    created_at: p.createdAt,
    badge: p.badgeChoice ?? null,
    supporter_until: p.supporterUntil ?? null,
    supporter_months: p.supporterMonths ?? 0,
    name_colour: p.nameColour ?? null,
  }));
  const players = new Set(state.profiles.map((p) => p.id));
  const awards = (revoked(state).badges ?? []).filter((b) => players.has(b.userId));
  const badges = awards.map((b) => ({ user_id: b.userId, badge: b.badge, at: b.at, backfill: b.backfill }));
  const badgeRuns = awards.flatMap((b) => b.runs.map((r) => ({ user_id: b.userId, badge: b.badge, run_id: r.runId, drill: r.board.drill, duration_ms: r.board.durationMs })));
  const runs = state.runs.map((r) => ({
    user_id: r.userId,
    id: r.summary.id,
    at: r.summary.at,
    drill: r.summary.drill,
    duration_ms: r.summary.durationMs,
    played_ms: r.summary.endedAtMs ?? r.summary.durationMs,
    score: r.summary.score,
    accuracy: r.summary.accuracy,
    cm360: r.summary.cm360,
    data: r.summary,
    verified: r.verified,
    held: r.held,
    hidden: r.hidden,
    log_path: r.logPath,
    updated_at: r.updatedAt,
  }));
  const docs = state.docs.map((d) => ({
    user_id: d.userId,
    kind: d.kind,
    id: d.id,
    data: d.data,
    changed_at: d.changedAt,
    deleted: d.deleted,
    updated_at: d.updatedAt,
  }));
  const daily = (state.daily ?? []).map((d) => ({
    user_id: d.userId,
    run_id: d.runId,
    day: d.day,
    at: d.at,
    score: d.score,
    accuracy: d.accuracy,
    cm360: d.cm360,
    held: d.held,
  }));
  const logs = Object.keys(state.logs).map((name) => ({ name }));
  const at = (ms: number) => new Date(ms).toISOString();
  const atOrNull = (ms: number | null) => (ms === null ? null : at(ms));
  const rooms = (state.rooms ?? []).map((r) => ({
    id: r.id,
    code: r.code,
    host: r.host,
    public: r.public,
    locked: r.locked,
    settings: r.settings,
    match: r.match,
    created_at: at(r.createdAt),
    touched_at: at(r.touchedAt),
    closed_at: atOrNull(r.closedAt),
  }));
  const members = (state.rooms ?? []).flatMap((r) =>
    r.members.map((m) => ({
      room_id: r.id,
      user_id: m.userId,
      joined_at: at(m.joinedAt),
      seen_at: at(m.seenAt),
      ready_at: atOrNull(m.readyAt),
      watching: m.watching,
      kicked: m.kicked,
      left_at: atOrNull(m.leftAt),
      acts_at: atOrNull(m.actsAt ?? null),
      acts_n: m.actsN ?? 0,
    })),
  );
  const rounds = (state.rooms ?? []).flatMap((r) =>
    r.rounds.map((x) => ({
      room_id: r.id,
      round: x.round,
      match: x.match,
      config: x.config,
      seed: x.seed,
      twist: x.twist,
      go_at: at(x.goAt),
      deadline: at(x.deadline),
      roster: x.roster,
      closed_at: atOrNull(x.closedAt),
    })),
  );
  const results = (state.rooms ?? []).flatMap((r) =>
    r.results.map((y) => ({
      room_id: r.id,
      round: y.round,
      user_id: y.userId,
      status: y.status,
      reason: y.reason,
      score: y.score,
      hits: y.hits,
      shots: y.shots,
      accuracy: y.accuracy,
      place: y.place,
      points: y.points,
      at: at(y.at),
    })),
  );
  const roomLimits = (state.roomLimits ?? []).map((l) => ({ user_id: l.userId, kind: l.kind, at: at(l.at), room_id: l.roomId ?? null, round: l.round ?? null }));

  const [{ withBadges }] = await db.sql<{ withBadges: boolean }>(`select to_regclass('public.badges') is not null as "withBadges"`);

  await db.sql('begin');
  try {
    await db.sql('set local session_replication_role = replica');
    await db.sql(`insert into auth.users (id) select x.id from jsonb_to_recordset($1::jsonb) as x(id uuid)`, [JSON.stringify(users)]);
    await db.sql(
      `insert into public.profiles (id, handle, avatar_url, bio, country, socials, setup, finder,
         show_setup, show_finder, handle_changed_at, banned, created_at)
       select * from jsonb_to_recordset($1::jsonb) as x(id uuid, handle text, avatar_url text, bio text, country text,
         socials jsonb, setup jsonb, finder jsonb,
         show_setup boolean, show_finder boolean,
         handle_changed_at timestamptz, banned boolean, created_at timestamptz)`,
      [JSON.stringify(profiles)],
    );
    if (withBadges) {
      await db.sql(
        `update public.profiles p set badge = x.badge from jsonb_to_recordset($1::jsonb) as x(id uuid, badge text) where p.id = x.id and x.badge is not null`,
        [JSON.stringify(profiles.map(({ id, badge }) => ({ id, badge })))],
      );
    }
    const [{ withSupporter }] = await db.sql<{ withSupporter: boolean }>(
      `select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'name_colour') as "withSupporter"`,
    );
    if (withSupporter) {
      await db.sql(
        `update public.profiles p set supporter_until = x.supporter_until, supporter_months = x.supporter_months, name_colour = x.name_colour
         from jsonb_to_recordset($1::jsonb) as x(id uuid, supporter_until timestamptz, supporter_months integer, name_colour text) where p.id = x.id`,
        [JSON.stringify(profiles.map(({ id, supporter_until, supporter_months, name_colour }) => ({ id, supporter_until, supporter_months, name_colour })))],
      );
    }
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified, held,
         hidden, log_path, updated_at)
       select * from jsonb_to_recordset($1::jsonb) as x(user_id uuid, id uuid, at timestamptz, drill text, duration_ms integer,
         played_ms integer, score double precision, accuracy double precision, cm360 double precision, data jsonb,
         verified boolean, held boolean, hidden boolean, log_path text, updated_at timestamptz)`,
      [JSON.stringify(runs)],
    );
    if (withBadges) {
      await db.sql(
        `insert into public.badges (user_id, badge, at, backfill)
         select * from jsonb_to_recordset($1::jsonb) as x(user_id uuid, badge text, at timestamptz, backfill boolean)`,
        [JSON.stringify(badges)],
      );
      await db.sql(
        `insert into public.badge_runs (user_id, badge, run_id, drill, duration_ms)
         select * from jsonb_to_recordset($1::jsonb) as x(user_id uuid, badge text, run_id uuid, drill text, duration_ms integer)`,
        [JSON.stringify(badgeRuns)],
      );
    }
    await db.sql(
      `insert into public.docs (user_id, kind, id, data, changed_at, deleted, updated_at)
       select * from jsonb_to_recordset($1::jsonb) as x(user_id uuid, kind text, id text, data jsonb, changed_at timestamptz,
         deleted boolean, updated_at timestamptz)`,
      [JSON.stringify(docs)],
    );
    // A database migrated only up to before 000021 has no daily_runs: it gets no daily verdicts.
    const [{ has }] = await db.sql<{ has: boolean }>(`select to_regclass('public.daily_runs') is not null as has`);
    if (has) await db.sql(
      `insert into public.daily_runs (user_id, run_id, day, at, score, accuracy, cm360, held)
       select * from jsonb_to_recordset($1::jsonb) as x(user_id uuid, run_id uuid, day integer, at timestamptz,
         score double precision, accuracy double precision, cm360 double precision, held boolean)`,
      [JSON.stringify(daily)],
    );
    // A database migrated only up to before 000022 has no rooms: it gets none.
    const [{ rooms: hasRooms }] = await db.sql<{ rooms: boolean }>(`select to_regclass('public.rooms') is not null as rooms`);
    if (hasRooms) {
      await db.sql(
        `insert into public.rooms (id, code, host, public, locked, settings, match, created_at, touched_at, closed_at)
         select * from jsonb_to_recordset($1::jsonb) as x(id uuid, code text, host uuid, public boolean, locked boolean, settings jsonb,
           match integer, created_at timestamptz, touched_at timestamptz, closed_at timestamptz)`,
        [JSON.stringify(rooms)],
      );
      await db.sql(
        `insert into public.room_members (room_id, user_id, joined_at, seen_at, ready_at, watching, kicked, left_at, acts_at, acts_n)
         select * from jsonb_to_recordset($1::jsonb) as x(room_id uuid, user_id uuid, joined_at timestamptz, seen_at timestamptz,
           ready_at timestamptz, watching boolean, kicked boolean, left_at timestamptz, acts_at timestamptz, acts_n integer)`,
        [JSON.stringify(members)],
      );
      await db.sql(
        `insert into public.room_rounds (room_id, round, match, config, seed, twist, go_at, deadline, roster, closed_at)
         select * from jsonb_to_recordset($1::jsonb) as x(room_id uuid, round integer, match integer, config jsonb, seed bigint,
           twist text, go_at timestamptz, deadline timestamptz, roster uuid[], closed_at timestamptz)`,
        [JSON.stringify(rounds)],
      );
      await db.sql(
        `insert into public.room_results (room_id, round, user_id, status, reason, score, hits, shots, accuracy, place, points, at)
         select * from jsonb_to_recordset($1::jsonb) as x(room_id uuid, round integer, user_id uuid, status text, reason text,
           score double precision, hits integer, shots integer, accuracy double precision, place integer, points integer, at timestamptz)`,
        [JSON.stringify(results)],
      );
      await db.sql(
        `insert into public.room_limits (user_id, kind, at, room_id, round)
         select * from jsonb_to_recordset($1::jsonb) as x(user_id uuid, kind text, at timestamptz, room_id uuid, round integer)`,
        [JSON.stringify(roomLimits)],
      );
    }
    await db.sql(`insert into storage.objects (bucket_id, name) select 'logs', x.name from jsonb_to_recordset($1::jsonb) as x(name text)`, [
      JSON.stringify(logs),
    ]);
    await db.sql('commit');
  } catch (e) {
    await db.sql('rollback');
    throw e;
  }
}
