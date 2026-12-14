import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { K } from '../../e2e/scripts';
import { fakeRoomAct, fakeRoomState } from '../account/fake/rooms';
import { fakeDeps } from '../account/fake/server';
import { emptyState, type FakeAttack, type FakeRoom, type FakeState } from '../account/fake/state';
import { gzip } from '../account/gzip';
import { inhuman } from '../account/plausibility';
import { humanRun, perfectRun, scriptedArcadeRun, type Arrival } from '../account/testing';
import { MAX_SUBMIT_BYTES, encodeLog } from '../account/wire';
import { summaryOf } from '../game/setup';
import { defaultStep, encodePreset, type Preset } from '../preset';
import { ROOM_CODE_ALPHABET } from '../rooms/code';
import { ROOM_REPLAYS_SLOT_MAX, ROUND_GRACE_MS, ROUND_LEAD_MS } from '../rooms/constants';
import { resolveRoomSettings, roundRunConfig, storedSettingsOf, type RoomSettingsInput, type RoundConfig, type StoredRoomSettings } from '../rooms/settings';
import type { RoomAction } from '../rooms/state';
import { EV_INCOMING, EV_STOP, replay, replayRun, unpackIncoming, type RunLog, type RunResult } from '../sim';
import { STANDING_ALIVE } from '../sim/arcade/tuning';
import { DEFAULT_SETTINGS, type RunSummary } from '../store';
import { JUDGE_CLAIM_MS, handleRoomCreate, handleRoomJoin, handleRoomSettings, handleRoomStart, handleRoomSubmit, roomPlayer } from './rooms';
import type { RoomRoundRow, ServerDeps } from './store';

const ME = '00000000-0000-4000-8000-000000000001';
const YOU = '00000000-0000-4000-8000-000000000002';
const THEM = '00000000-0000-4000-8000-000000000003';
/** A user with no profile. */
const NOBODY = '00000000-0000-4000-8000-000000000009';
const NOW = Date.parse('2026-12-09T12:00:00.000Z');
/** The round seed every start in these tests draws (deps.seed past the codes queued). */
const SEED = 424242;

const GRID15: RoomSettingsInput = { drill: 'gridshot', durationMs: 15000, twist: null, match: 'one' };
const GRID15_TINY: RoomSettingsInput = { drill: 'gridshot', durationMs: 15000, twist: 'tiny', match: 'one' };

type Played = { log: RunLog; result: RunResult };

let state: FakeState;
let deps: ServerDeps;
/** deps.seed answers these first, then SEED. */
let seeds: number[];

const clock = (ms: number) => vi.setSystemTime(ms);
const at = () => Date.now();

function profileOf(id: string, handle: string): FakeState['profiles'][number] {
  return {
    id,
    handle,
    avatarUrl: null,
    bio: '',
    country: null,
    socials: {},
    setup: null,
    finder: null,
    createdAt: new Date(NOW).toISOString(),
    showSetup: true,
    showFinder: true,
    handleChangedAt: null,
    banned: false,
  };
}

const addPlayer = (id: string, handle: string) => {
  state.users.push({ id, avatarUrl: null });
  state.profiles.push(profileOf(id, handle));
};
const ban = (id: string) => {
  state.profiles = state.profiles.map((p) => (p.id === id ? { ...p, banned: true } : p));
};

/** The deps.seed value whose share of 2^32 picks symbol `ch` of the code alphabet. */
const seedFor = (ch: string) => Math.floor(((ROOM_CODE_ALPHABET.indexOf(ch) + 0.5) * 2 ** 32) / ROOM_CODE_ALPHABET.length);
const queueCode = (code: string) => seeds.push(...[...code].map(seedFor));

const act = (user: string, code: string, a: RoomAction) => fakeRoomAct(state, user, code, a, at(), () => {});
const roomOf = (code: string): FakeRoom => state.rooms!.find((r) => r.code === code && r.closedAt === null)!;

const cache = new Map<string, Played>();
function once(key: string, make: () => Played): Played {
  let run = cache.get(key);
  if (!run) cache.set(key, (run = make()));
  return run;
}
/** An honest run of `config` on `seed`, played the way a member plays the round. */
const honest = (config: RoundConfig, seed: number) => once(`h ${JSON.stringify(config)} ${seed}`, () => humanRun(roundRunConfig(config, seed, K)));

/** The summary the client sends: summaryOf with the room label alone (never a twist), as the arena labels a room run. */
const summaryAs = (run: Played, room: { id: string; round: number }): RunSummary =>
  summaryOf(run.result, run.log.cfg.seed, DEFAULT_SETTINGS, true, crypto.randomUUID(), new Date().toISOString(), run.log.cfg.params, { room });

async function submission(run: Played, roomId: string, round: number, over: Partial<RunSummary> = {}): Promise<{ meta: unknown; logGz: Uint8Array }> {
  const summary = { ...summaryAs(run, { id: roomId, round }), ...over };
  return { meta: JSON.parse(JSON.stringify({ round, summary })), logGz: await gzip(encodeLog(run.log)!) };
}

/** ME makes a room of `settings`, YOU joins; its code and id. */
async function room(settings: RoomSettingsInput = GRID15): Promise<{ code: string; id: string }> {
  const made = await handleRoomCreate(deps, ME, { settings });
  expect(made.status).toBe(200);
  const { code, id } = made.body as { code: string; id: string };
  expect(await handleRoomJoin(deps, YOU, code)).toEqual({ status: 200, body: { id } });
  return { code, id };
}

/** A room with ME and YOU ready, and its first round started: the round's row as the fake holds it. */
async function started(settings: RoomSettingsInput = GRID15) {
  const { code, id } = await room(settings);
  act(ME, code, { kind: 'ready', on: true });
  act(YOU, code, { kind: 'ready', on: true });
  const go = await handleRoomStart(deps, ME, code, {});
  expect(go.status).toBe(200);
  const { round, goAt } = go.body as { round: number; goAt: number };
  const rr = roomOf(code).rounds.find((r) => r.round === round)!;
  return { code, id, round, goAt, config: rr.config, seed: rr.seed };
}

const resultOf = (code: string, user: string, round: number) => roomOf(code).results.find((x) => x.userId === user && x.round === round);
const submit = (user: string, code: string, s: { meta: unknown; logGz: Uint8Array }) => handleRoomSubmit(deps, user, code, s.meta, s.logGz);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  clock(NOW);
  state = emptyState();
  addPlayer(ME, 'me');
  addPlayer(YOU, 'you');
  addPlayer(THEM, 'them');
  state.users.push({ id: NOBODY, avatarUrl: null });
  seeds = [];
  const d = await fakeDeps(
    () => state,
    (s) => void (state = s),
  );
  deps = { ...d, seed: () => seeds.shift() ?? SEED };
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('roomPlayer', () => {
  it('401 unauthorised signed out or for an unknown token, 403 no_handle without a profile, else the user and their ban', async () => {
    expect(await roomPlayer(deps, null)).toEqual({ status: 401, body: { error: 'unauthorised' } });
    expect(await roomPlayer(deps, 'nope')).toEqual({ status: 401, body: { error: 'unauthorised' } });
    expect(await roomPlayer(deps, NOBODY)).toEqual({ status: 403, body: { error: 'no_handle' } });
    expect(await roomPlayer(deps, ME)).toEqual({ user: ME, banned: false });
    ban(ME);
    expect(await roomPlayer(deps, ME)).toEqual({ user: ME, banned: true });
  });
});

describe('create', () => {
  it('makes a room with a code of the alphabet and the resolved settings', async () => {
    const r = await handleRoomCreate(deps, ME, { settings: GRID15 });
    expect(r.status).toBe(200);
    const { code, id } = r.body as { code: string; id: string };
    expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}$/);
    const made = roomOf(code);
    expect(made.id).toBe(id);
    expect(made.host).toBe(ME);
    expect(made.settings).toEqual(resolveRoomSettings(GRID15, new Date(NOW).toISOString()));
  });

  it('signed out 401, no handle 403 no_handle, banned 403 banned', async () => {
    expect(await handleRoomCreate(deps, null, { settings: GRID15 })).toEqual({ status: 401, body: { error: 'unauthorised' } });
    expect(await handleRoomCreate(deps, NOBODY, { settings: GRID15 })).toEqual({ status: 403, body: { error: 'no_handle' } });
    ban(ME);
    expect(await handleRoomCreate(deps, ME, { settings: GRID15 })).toEqual({ status: 403, body: { error: 'banned' } });
    expect(state.rooms ?? []).toEqual([]);
  });

  it('a bad length or body is 400 bad_request, a two-step code 400 one_drill', async () => {
    const bad = { status: 400, body: { error: 'bad_request' } };
    expect(await handleRoomCreate(deps, ME, { settings: { ...GRID15, durationMs: 45000 } })).toEqual(bad);
    expect(await handleRoomCreate(deps, ME, null)).toEqual(bad);
    expect(await handleRoomCreate(deps, ME, [GRID15])).toEqual(bad);
    expect(await handleRoomCreate(deps, ME, {})).toEqual(bad);
    const two = encodePreset(preset([defaultStep('flicks'), defaultStep('gridshot')]));
    expect(await handleRoomCreate(deps, ME, { settings: { code: two, match: 'one' } })).toEqual({ status: 400, body: { error: 'one_drill' } });
    expect(state.rooms ?? []).toEqual([]);
  });

  it('a code collision is retried with a new code', async () => {
    queueCode('AAAA');
    const theirs = await handleRoomCreate(deps, YOU, { settings: GRID15 });
    expect(theirs.body).toMatchObject({ code: 'AAAA' });
    queueCode('AAAA');
    queueCode('BBBB');
    const mine = await handleRoomCreate(deps, ME, { settings: GRID15 });
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({ code: 'BBBB' });
  });

  it('503 busy after 5 codes taken', async () => {
    queueCode('AAAA');
    await handleRoomCreate(deps, YOU, { settings: GRID15 });
    for (let i = 0; i < 5; i++) queueCode('AAAA');
    const create = vi.spyOn(deps.store, 'roomCreate');
    expect(await handleRoomCreate(deps, ME, { settings: GRID15 })).toEqual({ status: 503, body: { error: 'busy' } });
    expect(create).toHaveBeenCalledTimes(5);
  });

  it('busy and too_fast are 429; have_room is 409 with the code of the room the player is in', async () => {
    const create = vi.spyOn(deps.store, 'roomCreate');
    create.mockResolvedValueOnce({ error: 'busy' });
    expect(await handleRoomCreate(deps, ME, { settings: GRID15 })).toEqual({ status: 429, body: { error: 'busy' } });
    create.mockResolvedValueOnce({ error: 'too_fast' });
    expect(await handleRoomCreate(deps, ME, { settings: GRID15 })).toEqual({ status: 429, body: { error: 'too_fast' } });
    create.mockRestore();
    const { code } = await room();
    expect(await handleRoomCreate(deps, ME, { settings: GRID15 })).toEqual({ status: 409, body: { error: 'have_room', code } });
    expect(await handleRoomCreate(deps, YOU, { settings: GRID15 })).toEqual({ status: 409, body: { error: 'have_room', code } });
  });
});

describe('join', () => {
  it('signed out 401, no handle 403, banned 403, a code that is no code 404 without a lookup', async () => {
    const { code } = await room();
    expect(await handleRoomJoin(deps, null, code)).toEqual({ status: 401, body: { error: 'unauthorised' } });
    expect(await handleRoomJoin(deps, NOBODY, code)).toEqual({ status: 403, body: { error: 'no_handle' } });
    ban(THEM);
    expect(await handleRoomJoin(deps, THEM, code)).toEqual({ status: 403, body: { error: 'banned' } });
    const join = vi.spyOn(deps.store, 'roomJoin');
    for (const bad of ['IIII', 'ABC', 'ABCDE', 'AB1C', ''])
      expect(await handleRoomJoin(deps, ME, bad)).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(join).not.toHaveBeenCalled();
  });

  it('k7qx resolves K7QX', async () => {
    queueCode('K7QX');
    const made = await handleRoomCreate(deps, ME, { settings: GRID15 });
    expect(made.body).toMatchObject({ code: 'K7QX' });
    expect(await handleRoomJoin(deps, YOU, 'k7qx')).toEqual({ status: 200, body: { id: (made.body as { id: string }).id } });
  });

  it('not_found 404, full 409, kicked 403, locked 403, too_fast 429', async () => {
    expect(await handleRoomJoin(deps, THEM, 'ZZZZ')).toEqual({ status: 404, body: { error: 'not_found' } });
    const { code } = await room();
    act(ME, code, { kind: 'kick', userId: YOU });
    expect(await handleRoomJoin(deps, YOU, code)).toEqual({ status: 403, body: { error: 'kicked' } });
    act(ME, code, { kind: 'lock', on: true });
    expect(await handleRoomJoin(deps, THEM, code)).toEqual({ status: 403, body: { error: 'locked' } });
    act(ME, code, { kind: 'lock', on: false });
    for (let i = 0; i < 7; i++) {
      const id = `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`;
      addPlayer(id, `p${i}`);
      expect((await handleRoomJoin(deps, id, code)).status).toBe(200);
    }
    expect(await handleRoomJoin(deps, THEM, code)).toEqual({ status: 409, body: { error: 'full' } });
    vi.spyOn(deps.store, 'roomJoin').mockResolvedValueOnce({ error: 'too_fast' });
    expect(await handleRoomJoin(deps, THEM, code)).toEqual({ status: 429, body: { error: 'too_fast' } });
  });
});

const NOW_ISO = new Date(NOW).toISOString();
const preset = (steps: Preset['steps'], name = 'meet me at the bridge'): Preset => ({ id: 'x', name, steps, createdAt: NOW_ISO, updatedAt: NOW_ISO });
const precision45 = { ...defaultStep('precision'), durationMs: 45000 };

describe('settings', () => {
  it('only the host, only a member, only in the lobby', async () => {
    const { code } = await room();
    const next = { settings: { ...GRID15, durationMs: 30000 } };
    expect(await handleRoomSettings(deps, YOU, code, next)).toEqual({ status: 403, body: { error: 'not_host' } });
    // A non-member learns nothing about the code: 404, as for a code with no room.
    expect(await handleRoomSettings(deps, THEM, code, next)).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(await handleRoomSettings(deps, ME, 'ZZZZ', next)).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(await handleRoomSettings(deps, ME, 'IIII', next)).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(await handleRoomSettings(deps, ME, code, { settings: { ...GRID15, durationMs: 1 } })).toEqual({ status: 400, body: { error: 'bad_request' } });
    expect(await handleRoomSettings(deps, ME, code, null)).toEqual({ status: 400, body: { error: 'bad_request' } });
    const two = encodePreset(preset([defaultStep('flicks'), defaultStep('gridshot')]));
    expect(await handleRoomSettings(deps, ME, code, { settings: { code: two, match: 'one' } })).toEqual({ status: 400, body: { error: 'one_drill' } });
    expect(await handleRoomSettings(deps, ME, code.toLowerCase(), next)).toEqual({ status: 200, body: { ok: true } });
    expect(roomOf(code).settings.config.durationMs).toBe(30000);
    act(ME, code, { kind: 'ready', on: true });
    act(YOU, code, { kind: 'ready', on: true });
    expect((await handleRoomStart(deps, ME, code, {})).status).toBe(200);
    expect(await handleRoomSettings(deps, ME, code, { settings: GRID15 })).toEqual({ status: 409, body: { error: 'busy' } });
    ban(ME);
    expect(await handleRoomSettings(deps, ME, code, { settings: GRID15 })).toEqual({ status: 403, body: { error: 'banned' } });
  });

  it("a code is decoded on the server: the stored config is resolveRoomSettings's, and nothing the player wrote is stored", async () => {
    const { code } = await room();
    const custom = encodePreset(preset([precision45]));
    expect(await handleRoomSettings(deps, ME, code, { settings: { code: custom, match: 'ft3' } })).toEqual({ status: 200, body: { ok: true } });
    const resolved = resolveRoomSettings({ code: custom, match: 'ft3' }, NOW_ISO) as StoredRoomSettings;
    const stored = roomOf(code).settings;
    expect(stored.config).toEqual(resolved.config);
    expect(stored.drill).toEqual({ kind: 'code', name: 'preset', step: precision45 });
    expect(stored.match).toBe('ft3');
    expect(JSON.stringify(stored)).not.toContain('bridge');
    // It reads back as stored settings (the Supabase mapping's check).
    expect(storedSettingsOf(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
  });

  it('a room made with a code stores no name either', async () => {
    const custom = encodePreset(preset([precision45]));
    const made = await handleRoomCreate(deps, ME, { settings: { code: custom, match: 'one' } });
    expect(made.status).toBe(200);
    const stored = roomOf((made.body as { code: string }).code).settings;
    expect(stored.drill).toEqual({ kind: 'code', name: 'preset', step: precision45 });
    expect(JSON.stringify(stored)).not.toContain('bridge');
  });
});

describe('start', () => {
  it('force is passed through with the seed deps.seed draws', async () => {
    const { code } = await room();
    const start = vi.spyOn(deps.store, 'roomStart').mockResolvedValue({ round: 1, goAt: NOW + ROUND_LEAD_MS });
    expect(await handleRoomStart(deps, ME, code, { force: true })).toEqual({ status: 200, body: { round: 1, goAt: NOW + ROUND_LEAD_MS } });
    expect(start).toHaveBeenLastCalledWith(ME, code, SEED, true);
    await handleRoomStart(deps, ME, code.toLowerCase(), {});
    expect(start).toHaveBeenLastCalledWith(ME, code, SEED, false);
    await handleRoomStart(deps, ME, code, { force: false });
    expect(start).toHaveBeenLastCalledWith(ME, code, SEED, false);
    expect(await handleRoomStart(deps, ME, code, { force: 'yes' })).toEqual({ status: 400, body: { error: 'bad_request' } });
    expect(await handleRoomStart(deps, ME, code, null)).toEqual({ status: 400, body: { error: 'bad_request' } });
  });

  it('the round is stored with the seed drawn', async () => {
    const r = await started();
    expect(r.seed).toBe(SEED);
    expect(r.goAt).toBe(NOW + ROUND_LEAD_MS);
  });

  it('maps its errors: 404, 403 not_host, 409 busy, not_ready, need_2 and over, 403 banned', async () => {
    const { code } = await room();
    expect(await handleRoomStart(deps, ME, 'ZZZZ', {})).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(await handleRoomStart(deps, ME, 'IIII', {})).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(await handleRoomStart(deps, YOU, code, {})).toEqual({ status: 403, body: { error: 'not_host' } });
    expect(await handleRoomStart(deps, THEM, code, {})).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(await handleRoomStart(deps, ME, code, {})).toEqual({ status: 409, body: { error: 'not_ready' } });
    const start = vi.spyOn(deps.store, 'roomStart');
    for (const error of ['busy', 'not_ready', 'need_2', 'over'] as const) {
      start.mockResolvedValueOnce({ error });
      expect(await handleRoomStart(deps, ME, code, {})).toEqual({ status: 409, body: { error } });
    }
    start.mockResolvedValueOnce({ error: 'banned' });
    expect(await handleRoomStart(deps, ME, code, {})).toEqual({ status: 403, body: { error: 'banned' } });
    ban(ME);
    expect(await handleRoomStart(deps, ME, code, {})).toEqual({ status: 403, body: { error: 'banned' } });
    expect(await handleRoomStart(deps, null, code, {})).toEqual({ status: 401, body: { error: 'unauthorised' } });
  });
});

describe('submit', { timeout: 60000 }, () => {
  const ok = { status: 200, body: { status: 'ok' } };
  const voided = { status: 200, body: { status: 'void' } };

  it('a scripted run is ok with the replayed numbers; nothing is written to runs, daily, logs or submissions', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(ok);
    const replayed = replay(run.log);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'ok', reason: null, score: replayed.score, hits: replayed.hits, shots: replayed.shots, accuracy: replayed.accuracy });
    expect(replayed.score).toBeGreaterThan(0);
    expect(state.runs).toEqual([]);
    expect(state.daily ?? []).toEqual([]);
    expect(state.logs).toEqual({});
    expect(state.submissions).toEqual([]);
  });

  it("a twisted round's run, labelled with its room alone as the client labels it, verifies", async () => {
    const r = await started(GRID15_TINY);
    expect(r.config.variant).toEqual({ sizeMul: 0.6 });
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    const s = await submission(run, r.id, r.round);
    expect((s.meta as { summary: RunSummary }).summary.twist).toBeUndefined();
    expect(await submit(ME, r.code, s)).toEqual(ok);
  });

  it('a forged score is void (mismatch stored, never answered)', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    expect(await submit(ME, r.code, await submission(run, r.id, r.round, { score: run.result.score + 100 }))).toEqual(voided);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'void', reason: 'mismatch', score: 0, hits: 0, shots: 0, accuracy: 0 });
  });

  it('a run on another seed is void', async () => {
    const r = await started();
    const run = honest(r.config, r.seed + 1);
    clock(r.goAt + r.config.durationMs);
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(voided);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'void', reason: 'ineligible:room' });
  });

  it('a member not on the roster is 403 not_roster; signed out 401; no handle 403; past the size 413; no round 404', async () => {
    const { code } = await room();
    expect(await handleRoomSubmit(deps, ME, code, { round: 1, forfeit: true }, new Uint8Array())).toEqual({ status: 404, body: { error: 'no_round' } });
    act(ME, code, { kind: 'ready', on: true });
    act(YOU, code, { kind: 'ready', on: true });
    expect((await handleRoomStart(deps, ME, code, {})).status).toBe(200);
    expect((await handleRoomJoin(deps, THEM, code)).status).toBe(200);
    expect(await handleRoomSubmit(deps, THEM, code, { round: 1, forfeit: true }, new Uint8Array())).toEqual({ status: 403, body: { error: 'not_roster' } });
    expect(await handleRoomSubmit(deps, null, code, { round: 1, forfeit: true }, new Uint8Array())).toEqual({ status: 401, body: { error: 'unauthorised' } });
    expect(await handleRoomSubmit(deps, NOBODY, code, { round: 1, forfeit: true }, new Uint8Array())).toEqual({ status: 403, body: { error: 'no_handle' } });
    expect(await handleRoomSubmit(deps, ME, code, { round: 1, forfeit: true }, new Uint8Array(MAX_SUBMIT_BYTES + 1))).toEqual({ status: 413, body: { error: 'too_large' } });
    expect(await handleRoomSubmit(deps, ME, 'IIII', { round: 1, forfeit: true }, new Uint8Array())).toEqual({ status: 404, body: { error: 'no_round' } });
    expect(resultOf(code, THEM, 1)).toBeUndefined();
    expect(resultOf(code, ME, 1)).toBeUndefined();
  });

  it("the seed reaches the round's roster only: no route answer carries it, and room_state gives it to the roster alone", async () => {
    const { code } = await room();
    act(ME, code, { kind: 'ready', on: true });
    act(YOU, code, { kind: 'ready', on: true });
    const go = await handleRoomStart(deps, ME, code, {});
    expect(Object.keys(go.body).sort()).toEqual(['goAt', 'round']);
    expect((await handleRoomJoin(deps, THEM, code)).body).toEqual({ id: roomOf(code).id });
    const refused = await handleRoomSubmit(deps, THEM, code, { round: 1, forfeit: true }, new Uint8Array());
    expect(refused).toEqual({ status: 403, body: { error: 'not_roster' } });
    const seedSeen = (u: string) => {
      const read = fakeRoomState(state, u, code, at(), () => {});
      return 'kind' in read && read.kind === 'in' ? read.state.round?.seed : 'none';
    };
    expect(seedSeen(ME)).toBe(SEED);
    expect(seedSeen(THEM)).toBeNull();
  });

  it('a bad meta is 400 bad_request, with nothing stored', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    const s = await submission(run, r.id, r.round);
    const bad = { status: 400, body: { error: 'bad_request' } };
    for (const meta of [null, [], 'x', {}, { round: '1', forfeit: true }, { round: 1.5, forfeit: true }, { round: 1 }, { round: 1, summary: { id: 'x' } }, { round: 1, forfeit: 'yes' }])
      expect(await submit(ME, r.code, { meta, logGz: s.logGz })).toEqual(bad);
    expect(resultOf(r.code, ME, r.round)).toBeUndefined();
  });

  it('a log that does not decode is void (bad_log)', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    const s = await submission(run, r.id, r.round);
    expect(await submit(ME, r.code, { meta: s.meta, logGz: new Uint8Array([1, 2, 3]) })).toEqual(voided);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'void', reason: 'bad_log' });
  });

  it('an old round is 409 closed', async () => {
    const r = await started({ ...GRID15, match: 'ft3' });
    const run = honest(r.config, r.seed);
    expect(await handleRoomSubmit(deps, ME, r.code, { round: r.round, forfeit: true }, new Uint8Array())).toEqual({ status: 200, body: { status: 'dnf' } });
    expect(await handleRoomSubmit(deps, YOU, r.code, { round: r.round, forfeit: true }, new Uint8Array())).toEqual({ status: 200, body: { status: 'dnf' } });
    const next = await handleRoomStart(deps, ME, r.code, {});
    expect(next.body).toMatchObject({ round: r.round + 1 });
    clock((next.body as { goAt: number }).goAt + r.config.durationMs);
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual({ status: 409, body: { error: 'closed' } });
  });

  it('a retry while the round is open gets 409 done with the stored status', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    const s = await submission(run, r.id, r.round);
    expect(await submit(ME, r.code, s)).toEqual(ok);
    expect(await submit(ME, r.code, s)).toEqual({ status: 409, body: { error: 'done', status: 'ok' } });
    // A forged retry does not change the stored result.
    expect(await submit(ME, r.code, await submission(run, r.id, r.round, { score: 1 }))).toEqual({ status: 409, body: { error: 'done', status: 'ok' } });
    expect(resultOf(r.code, ME, r.round)?.status).toBe('ok');
  });

  it('a retry with a stored result is answered 409 done before any judging, while the round is open', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(ok);
    const write = vi.spyOn(deps.store, 'roomSubmit');
    // A summary that would be 400 and a log that would be void if judged: the stored result answers first.
    expect(await submit(ME, r.code, { meta: { round: r.round, summary: { id: 'x' } }, logGz: new Uint8Array([1, 2, 3]) })).toEqual({ status: 409, body: { error: 'done', status: 'ok' } });
    expect(await handleRoomSubmit(deps, ME, r.code, { round: r.round, forfeit: true }, new Uint8Array())).toEqual({ status: 409, body: { error: 'done', status: 'ok' } });
    expect(write).not.toHaveBeenCalled();
    expect(roomOf(r.code).rounds[0].closedAt).toBeNull();
    expect(resultOf(r.code, ME, r.round)?.status).toBe('ok');
  });

  it('a crafted room label through the fallback (another room, a round the caller is not on) is 404 no_round, nothing written', async () => {
    const r = await started();
    // THEM's own room, where THEM is no member of r's round.
    const theirs = await handleRoomCreate(deps, THEM, { settings: GRID15 });
    const theirCode = (theirs.body as { code: string }).code;
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    // Not a member of r's room: room_round is null, so the label decides, and room_submit refuses it.
    expect(await submit(THEM, r.code, await submission(run, r.id, r.round))).toEqual({ status: 404, body: { error: 'no_round' } });
    // A label naming r's room on THEM's own code: THEM's room has no round.
    expect(await submit(THEM, theirCode, await submission(run, r.id, r.round))).toEqual({ status: 404, body: { error: 'no_round' } });
    expect(resultOf(r.code, THEM, r.round)).toBeUndefined();
    expect(roomOf(r.code).results).toEqual([]);
  });

  it('the last submitter\'s retry after its own submission closed the round gets 409 done with ok (F2)', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    expect(await handleRoomSubmit(deps, YOU, r.code, { round: r.round, forfeit: true }, new Uint8Array())).toEqual({ status: 200, body: { status: 'dnf' } });
    clock(r.goAt + r.config.durationMs);
    const s = await submission(run, r.id, r.round);
    expect(await submit(ME, r.code, s)).toEqual(ok);
    expect(roomOf(r.code).rounds[0].closedAt).not.toBeNull();
    expect(await submit(ME, r.code, s)).toEqual({ status: 409, body: { error: 'done', status: 'ok' } });
  });

  it('too early is void too_soon', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + 1000);
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(voided);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'void', reason: 'too_soon' });
  });

  it('after the deadline the read closes the round: the late player holds a dnf, answered 409 done dnf (F2)', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs + ROUND_GRACE_MS + 1);
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual({ status: 409, body: { error: 'done', status: 'dnf' } });
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'dnf', reason: 'no_result' });
    expect(roomOf(r.code).rounds[0].closedAt).not.toBeNull();
  });

  it('the route holds the deadline itself: a round row still open past its deadline stores void late', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    const read = deps.store.roomRound.bind(deps.store);
    // The round as a read would see it if nobody had closed it yet, its deadline just passed.
    vi.spyOn(deps.store, 'roomRound').mockImplementation(async (u, c, claim) => {
      const row = await read(u, c, claim);
      return row && { ...row, deadline: Date.now() - 1 };
    });
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(voided);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'void', reason: 'late' });
  });

  it('a forfeit is dnf at once, and the round closes when the rest are in', async () => {
    const r = await started();
    expect(await handleRoomSubmit(deps, ME, r.code, { round: r.round, forfeit: true }, new Uint8Array())).toEqual({ status: 200, body: { status: 'dnf' } });
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'dnf', reason: 'forfeit', score: 0 });
    expect(roomOf(r.code).rounds[0].closedAt).toBeNull();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    expect(await submit(YOU, r.code, await submission(run, r.id, r.round))).toEqual(ok);
    expect(roomOf(r.code).rounds[0].closedAt).not.toBeNull();
    expect(resultOf(r.code, YOU, r.round)).toMatchObject({ place: 1 });
  });

  it('banned mid-round is void banned', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    ban(ME);
    clock(r.goAt + r.config.durationMs);
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(voided);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'void', reason: 'banned', score: 0 });
  });

  it('a banned player the tidy removed gets the stored dnf: 409 done dnf, not no_round (F14)', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    ban(ME);
    act(YOU, r.code, { kind: 'seen' });
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'dnf', reason: 'removed' });
    clock(r.goAt + r.config.durationMs);
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual({ status: 409, body: { error: 'done', status: 'dnf' } });
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'dnf', reason: 'removed' });
  });

  it('an inhuman-looking log is still ok: rooms have no inhuman check (F1)', async () => {
    const r = await started();
    const run = once(`p ${r.seed}`, () => perfectRun(roundRunConfig(r.config, r.seed, K), 50));
    expect(inhuman(run.log)).not.toBeNull();
    clock(r.goAt + r.config.durationMs);
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(ok);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'ok', score: replay(run.log).score });
  });

  it.each([
    ['a string', (n: number) => String(n)],
    ['a BigInt', (n: number) => BigInt(n)],
  ])("the round's seed read back as %s is the number the client played", async (_, as) => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    const read = deps.store.roomRound.bind(deps.store);
    vi.spyOn(deps.store, 'roomRound').mockImplementation(async (u, c, claim) => {
      const row = await read(u, c, claim);
      return row && ({ ...row, seed: as(row.seed) } as unknown as RoomRoundRow);
    });
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(ok);
  });

  it("a throw while judging stores void error (a round row whose seed is no uint32), never the reason in the answer", async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    const read = deps.store.roomRound.bind(deps.store);
    vi.spyOn(deps.store, 'roomRound').mockImplementation(async (u, c, claim) => {
      const row = await read(u, c, claim);
      return row && ({ ...row, seed: 'x' } as unknown as RoomRoundRow);
    });
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(voided);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'void', reason: 'error' });
  });
});

describe('submit bounds (the final fix wave)', { timeout: 60000 }, () => {
  /** Counts each unzip begun; while `hold` is set, every unzip waits on a gate the test opens. */
  function unzips(hold = false) {
    const seen = { n: 0, open: () => {} };
    const gate = new Promise<void>((r) => (seen.open = r));
    const Real = globalThis.DecompressionStream;
    vi.stubGlobal(
      'DecompressionStream',
      class {
        readonly writable: WritableStream<BufferSource>;
        readonly readable: ReadableStream<Uint8Array>;
        constructor(format: CompressionFormat) {
          const real = new Real(format);
          this.writable = real.writable;
          this.readable = hold ? real.readable.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ start: () => gate })) : real.readable;
          seen.n++;
        }
      },
    );
    return seen;
  }
  afterEach(() => vi.unstubAllGlobals());
  const replayRows = (u: string) => (state.roomLimits ?? []).filter((l) => l.userId === u && l.kind === 'replay').length;

  it('a start past the hourly limit is 429 too_fast', async () => {
    const { code } = await room();
    vi.spyOn(deps.store, 'roomStart').mockResolvedValueOnce({ error: 'too_fast' });
    expect(await handleRoomStart(deps, ME, code, {})).toEqual({ status: 429, body: { error: 'too_fast' } });
  });

  it('parallel submits for one slot replay once: the others answer 503 pending; a forfeit is not held up', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    const s = await submission(run, r.id, r.round);
    const z = unzips(true);
    const first = submit(ME, r.code, s);
    await vi.waitFor(() => expect(z.n).toBe(1));
    const rest = await Promise.all([submit(ME, r.code, s), submit(ME, r.code, s)]);
    expect(rest).toEqual([
      { status: 503, body: { error: 'pending' } },
      { status: 503, body: { error: 'pending' } },
    ]);
    expect(await handleRoomSubmit(deps, YOU, r.code, { round: r.round, forfeit: true }, new Uint8Array())).toEqual({ status: 200, body: { status: 'dnf' } });
    z.open();
    expect(await first).toEqual({ status: 200, body: { status: 'ok' } });
    expect(z.n).toBe(1);
    expect(replayRows(ME)).toBe(1);
    expect(replayRows(YOU)).toBe(0);
  });

  it('past the replay limits 429 too_fast, before any unzip', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    const z = unzips();
    state.roomLimits = [...(state.roomLimits ?? []), ...Array.from({ length: ROOM_REPLAYS_SLOT_MAX }, () => ({ userId: ME, kind: 'replay' as const, at: at() - 60_000, roomId: r.id, round: r.round }))];
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual({ status: 429, body: { error: 'too_fast' } });
    expect(z.n).toBe(0);
    expect(resultOf(r.code, ME, r.round)).toBeUndefined();
  });

  it('too soon on the database clock is void too_soon before any unzip', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt - 3000);
    const z = unzips();
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual({ status: 200, body: { status: 'void' } });
    expect(z.n).toBe(0);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'void', reason: 'too_soon' });
  });

  it("too soon for the summary's own end (go plus its length) is void too_soon before any unzip", async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + 1000);
    const z = unzips();
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual({ status: 200, body: { status: 'void' } });
    expect(z.n).toBe(0);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'void', reason: 'too_soon' });
  });

  it("late is judged on the database's clock, not the function's, before any unzip", async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    const read = deps.store.roomRound.bind(deps.store);
    vi.spyOn(deps.store, 'roomRound').mockImplementation(async (u, c, claim) => {
      const row = await read(u, c, claim);
      return row && { ...row, now: row.deadline + 1 };
    });
    const z = unzips();
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual({ status: 200, body: { status: 'void' } });
    expect(z.n).toBe(0);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'void', reason: 'late' });
  });

  it('a summary that does not parse is 400 before any claim; a round past int32 is 404 no_round', async () => {
    const r = await started();
    clock(r.goAt + r.config.durationMs);
    expect(await submit(ME, r.code, { meta: { round: r.round, summary: { id: 'x' } }, logGz: new Uint8Array([1]) })).toEqual({ status: 400, body: { error: 'bad_request' } });
    expect(replayRows(ME)).toBe(0);
    expect(await handleRoomSubmit(deps, ME, r.code, { round: 2 ** 31, forfeit: true }, new Uint8Array())).toEqual({ status: 404, body: { error: 'no_round' } });
    expect(await handleRoomSubmit(deps, ME, r.code, { round: 2 ** 31 - 1, forfeit: true }, new Uint8Array())).toEqual({ status: 409, body: { error: 'closed' } });
  });
});

describe('submit: arcade', { timeout: 60000 }, () => {
  const ok = { status: 200, body: { status: 'ok' } };
  const voided = { status: 200, body: { status: 'void' } };
  const KO60: RoomSettingsInput = { drill: 'gridshot', durationMs: 60000, twist: null, match: 'one', arcade: { win: 'knockout' } };
  const STOP_AT = 40000;

  /** YOU's attacks on ME: each sent 200 ms before ME logs it. */
  const FROM_YOU: readonly Arrival[] = (
    [
      [5000, 'tiny', 1],
      [14000, 'drift', 2],
      [23000, 'rush', 1],
      [31000, 'mirror', 1],
    ] as const
  ).map(([t, kind, level], i) => ({ t, a: { from: 1, seq: i + 1, kind, level, sentMs: t - 200 } }));

  /** ME's knockout run of round `r` (slot 0 of [ME, YOU]) under FROM_YOU, with a stop at STOP_AT. */
  const knockout = (r: { config: RoundConfig; seed: number }) =>
    once(`ko ${JSON.stringify(r.config)} ${r.seed}`, () => scriptedArcadeRun(roundRunConfig(r.config, r.seed, K, { slot: 0, roster: 2 }), { arrivals: FROM_YOU, stopAt: STOP_AT }));

  /** The rows an honest round leaves for ME's `run`: a row per send (to YOU), inserted 50 ms after it, and per incoming it logged (from YOU), inserted 200 ms before. */
  function rowsFor(run: Played, r: { round: number; goAt: number }): FakeAttack[] {
    const rows: FakeAttack[] = replayRun(run.log).arcade!.sends.map((x) => ({ round: r.round, from: ME, to: YOU, seq: x.seq, kind: x.kind, level: x.level, sentMs: x.sentMs, at: r.goAt + x.sentMs + 50 }));
    for (let i = 0; i < run.log.n; i++) {
      if (run.log.kind[i] !== EV_INCOMING) continue;
      const a = unpackIncoming(run.log.dx[i], run.log.dy[i])!;
      expect(a.from).toBe(1);
      rows.push({ round: r.round, from: YOU, to: ME, seq: a.seq, kind: a.kind, level: a.level, sentMs: a.sentMs, at: r.goAt + run.log.t[i] - 200 });
    }
    return rows;
  }

  /** A knockout round of ME and YOU with ME's run played, its rows stored and YOU out (dnf) unless `youOut` is false; the clock past ME's stop. */
  async function playedKnockout(youOut = true) {
    const r = await started(KO60);
    expect(r.config.arcade).toEqual({ v: 1, win: 'knockout' });
    expect(roomOf(r.code).rounds.find((x) => x.round === r.round)!.roster).toEqual([ME, YOU]);
    const run = knockout(r);
    roomOf(r.code).attacks = rowsFor(run, r);
    if (youOut) expect(await handleRoomSubmit(deps, YOU, r.code, { round: r.round, forfeit: true }, new Uint8Array())).toEqual({ status: 200, body: { status: 'dnf' } });
    clock(r.goAt + STOP_AT + 1000);
    return { r, run };
  }

  it('an arcade knockout submit stores standing and ok', async () => {
    const { r, run } = await playedKnockout();
    // The run sent and took attacks, and survived to its stop.
    expect(roomOf(r.code).attacks!.some((k) => k.from === ME)).toBe(true);
    expect(roomOf(r.code).attacks!.some((k) => k.to === ME)).toBe(true);
    expect(run.log.kind[run.log.n - 1]).toBe(EV_STOP);
    const standing = replay(run.log).standing!;
    expect(standing).toBeGreaterThanOrEqual(STANDING_ALIVE);
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(ok);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'ok', reason: null, standing });
  });

  it('a forged row voids with reason attacks', async () => {
    const { r, run } = await playedKnockout();
    const mine = roomOf(r.code).attacks!.filter((k) => k.from === ME);
    const last = mine[mine.length - 1];
    roomOf(r.code).attacks!.push({ ...last, seq: last.seq + 1, at: last.at + 500 });
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(voided);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'void', reason: 'attacks', score: 0, standing: null });
  });

  it('a dropped row aimed at the player voids with reason attacks', async () => {
    const { r, run } = await playedKnockout();
    const room = roomOf(r.code);
    const first = room.attacks!.findIndex((k) => k.to === ME);
    room.attacks!.splice(first, 1);
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(voided);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'void', reason: 'attacks' });
  });

  it('a stop while the other player has no result voids with reason stop', async () => {
    const { r, run } = await playedKnockout(false);
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(voided);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'void', reason: 'stop', standing: null });
  });

  it('the judge reads rows only after the claim is taken', async () => {
    const { r, run } = await playedKnockout();
    const calls: string[] = [];
    const store = deps.store;
    const round = store.roomRound.bind(store);
    const arcade = store.roomArcade.bind(store);
    const write = store.roomSubmit.bind(store);
    vi.spyOn(store, 'roomRound').mockImplementation(async (u, c, claim) => {
      const row = await round(u, c, claim);
      calls.push(`roomRound ${claim} ${row?.claim}`);
      return row;
    });
    vi.spyOn(store, 'roomArcade').mockImplementation(async (id, n) => {
      // The claim on ME's slot is held while the rows are read.
      const held = (state.roomLimits ?? []).some((l) => l.userId === ME && l.kind === 'replay' && l.roomId === id && l.round === n);
      calls.push(`roomArcade held=${held}`);
      return arcade(id, n);
    });
    vi.spyOn(store, 'roomSubmit').mockImplementation(async (u, id, n, result) => {
      calls.push(`roomSubmit ${result.status}`);
      return write(u, id, n, result);
    });
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(ok);
    expect(calls).toEqual([`roomRound ${r.round} ok`, 'roomArcade held=true', 'roomSubmit ok']);
  });

  it('a run void before the rows are due never reads them', async () => {
    const { r, run } = await playedKnockout();
    const read = vi.spyOn(deps.store, 'roomArcade');
    // A forged standing fails the replay's match.
    expect(await submit(ME, r.code, await submission(run, r.id, r.round, { standing: run.result.standing! + 1 }))).toEqual(voided);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'void', reason: 'mismatch' });
    expect(read).not.toHaveBeenCalled();
  });

  it('a failed read of the rows answers 500 failed and stores nothing; a retry is pending until the claim lapses, then judged afresh', async () => {
    const { r, run } = await playedKnockout();
    const sub = await submission(run, r.id, r.round);
    const read = vi.spyOn(deps.store, 'roomArcade').mockRejectedValueOnce(new Error('connection reset'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await submit(ME, r.code, sub)).toEqual({ status: 500, body: { error: 'failed' } });
    expect(resultOf(r.code, ME, r.round)).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);
    // The claim (10 s) still holds the slot: the client's retry waits.
    expect(await submit(ME, r.code, sub)).toEqual({ status: 503, body: { error: 'pending' } });
    expect(read).toHaveBeenCalledTimes(1);
    clock(at() + 10_001);
    expect(await submit(ME, r.code, sub)).toEqual(ok);
    expect(read).toHaveBeenCalledTimes(2);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'ok', reason: null });
  });

  it('a judge whose read of the rows ends more than JUDGE_CLAIM_MS after its claim answers 500 failed and stores nothing; at JUDGE_CLAIM_MS it judges', async () => {
    expect(JUDGE_CLAIM_MS).toBe(9000);
    const { r, run } = await playedKnockout();
    const sub = await submission(run, r.id, r.round);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // The server's clock, moved on by `slow` while the rows are read (the claim was taken before).
    let slow = 0;
    const base = deps.now;
    deps = { ...deps, now: () => base() + slow };
    const arcade = deps.store.roomArcade.bind(deps.store);
    const spy = vi.spyOn(deps.store, 'roomArcade').mockImplementation(async (id, n) => {
      slow = spy.mock.calls.length === 1 ? JUDGE_CLAIM_MS + 1 : JUDGE_CLAIM_MS;
      return arcade(id, n);
    });
    expect(await submit(ME, r.code, sub)).toEqual({ status: 500, body: { error: 'failed' } });
    expect(resultOf(r.code, ME, r.round)).toBeUndefined();
    slow = 0;
    clock(at() + 10_001);
    expect(await submit(ME, r.code, sub)).toEqual(ok);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'ok' });
  });

  it('a classic round never reads rows and stores no standing', async () => {
    const r = await started();
    const run = honest(r.config, r.seed);
    clock(r.goAt + r.config.durationMs);
    const read = vi.spyOn(deps.store, 'roomArcade');
    expect(await submit(ME, r.code, await submission(run, r.id, r.round))).toEqual(ok);
    expect(read).not.toHaveBeenCalled();
    expect(resultOf(r.code, ME, r.round)).toMatchObject({ status: 'ok', standing: null });
  });
});
