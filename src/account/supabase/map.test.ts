import { describe, expect, it } from 'vitest';
import { RULES_VERSION } from '../../sim';
import type { RunSummary } from '../../store';
import { dailyFor } from '../../daily/def';
import { resolveRoomSettings, type StoredRoomSettings } from '../../rooms/settings';
import { storageBannerUrl } from '../bannerUpload';
import {
  avatarOf,
  bestRowOf,
  boardRowOf,
  dailyMeOf,
  dailyDayOf,
  dailyTodayOf,
  cursorOf,
  docOf,
  errorOf,
  keysetAfter,
  parseCursor,
  profileOfRow,
  publicAvatarOf,
  publicProfileOfJson,
  publicRunOf,
  seriesPointOf,
  reaching,
  timed,
  FETCH_TIMEOUT_MS,
  recentRowOf,
  roomPeekOf,
  roomPeeksOf,
  roomReadOf,
  rowOfDoc,
  rowOfRun,
  runRowOf,
  seasonRowOf,
  sessionUserOf,
  Unreachable,
} from './map';

const ID = '11111111-1111-4111-8111-111111111111';
const RUN = '22222222-2222-4222-8222-222222222222';
const AVATAR = 'https://cdn.discordapp.com/avatars/1/a.png';
const ORIGIN = 'https://abcdefghijklmnopqrst.supabase.co';

const PROFILE_ROW = {
  id: ID,
  handle: 'someone',
  avatar_url: AVATAR,
  bio: 'hi',
  country: 'se',
  socials: { twitch: 'someone', bogus: 'y', x: 'a'.repeat(16) },
  setup: { mouse: 'viper', dpi: 1600, cm360: 34, gameId: null },
  finder: { state: 'found', cm360: 34 },
  show_setup: false,
  show_finder: true,
  handle_changed_at: '2026-12-01T10:00:00.123456+00:00',
  created_at: '2026-11-01T00:00:00+00:00',
};

function summary(over: Partial<RunSummary> = {}): RunSummary {
  return {
    id: RUN,
    at: '2026-01-01T00:00:01.000Z',
    drill: 'gridshot',
    durationMs: 30000,
    seed: 1,
    score: 101,
    hits: 10,
    shots: 12,
    accuracy: 10 / 12,
    mouseId: 'mouse-1',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 30,
    gameId: null,
    raw: true,
    rules: RULES_VERSION,
    ...over,
  };
}

describe('profileOfRow', () => {
  it('maps a profiles row, snake to camel, socials repaired and times re-serialised', () => {
    expect(profileOfRow(PROFILE_ROW)).toEqual({
      id: ID,
      handle: 'someone',
      avatarUrl: AVATAR,
      bio: 'hi',
      country: 'se',
      socials: { twitch: 'someone' },
      setup: { mouse: 'viper', dpi: 1600, cm360: 34, gameId: null },
      finder: { state: 'found', cm360: 34 },
      badgeChoice: null,
      avatarCustom: false,
      avatarHidden: false,
      createdAt: '2026-11-01T00:00:00.000Z',
      showSetup: false,
      showFinder: true,
      handleChangedAt: '2026-12-01T10:00:00.123Z',
      supporterUntil: null,
      supporterMonths: 0,
      nameColourChoice: null,
      bannerSet: false,
      bannerUrl: null,
      bannerHidden: false,
    });
  });

  it('own profile supporter facts and name colour pick, as stored', () => {
    const row = { ...PROFILE_ROW, supporter_until: '2027-01-09T10:00:00.5+00:00', supporter_months: 7, name_colour: 'teal' };
    expect(profileOfRow(row)).toMatchObject({ supporterUntil: '2027-01-09T10:00:00.500Z', supporterMonths: 7, nameColourChoice: 'teal' });
    // A lapsed time is kept as it is: the owner's row holds the facts, not the verdict.
    expect(profileOfRow({ ...row, supporter_until: '2020-01-01T00:00:00+00:00' })?.supporterUntil).toBe('2020-01-01T00:00:00.000Z');
    // Unknown or missing values (a database before the columns): none.
    for (const name_colour of [null, undefined, 'red', 'Teal', 7]) expect(profileOfRow({ ...row, name_colour })?.nameColourChoice).toBeNull();
    for (const supporter_months of [undefined, -1, 1.5, '7']) expect(profileOfRow({ ...row, supporter_months })?.supporterMonths).toBe(0);
    for (const supporter_until of [undefined, null, 'soon']) expect(profileOfRow({ ...row, supporter_until })?.supporterUntil).toBeNull();
  });

  it('own banner: the stamp and format as the stored file\'s URL under the project\'s origin, shown or not, and the owner\'s flag', () => {
    const row = { ...PROFILE_ROW, banner_hidden: false, banner_at: '2026-12-04T06:00:00.123+00:00', banner_ext: 'webp' };
    const v = Date.parse('2026-12-04T06:00:00.123Z');
    expect(profileOfRow(row, ORIGIN)).toMatchObject({ bannerSet: true, bannerUrl: storageBannerUrl(ORIGIN, ID, 'webp', v), bannerHidden: false });
    expect(profileOfRow({ ...row, banner_ext: 'jpg' }, ORIGIN)).toMatchObject({ bannerSet: true, bannerUrl: storageBannerUrl(ORIGIN, ID, 'jpg', v) });
    // A format off the list: the stamp is known, there is no URL to build.
    for (const banner_ext of ['png', null, undefined]) expect(profileOfRow({ ...row, banner_ext }, ORIGIN)).toMatchObject({ bannerSet: true, bannerUrl: null });
    // Without the origin there is no URL to build; the stamp is still known.
    expect(profileOfRow(row)).toMatchObject({ bannerSet: true, bannerUrl: null });
    expect(profileOfRow({ ...row, banner_hidden: true, banner_at: null }, ORIGIN)).toMatchObject({ bannerSet: false, bannerUrl: null, bannerHidden: true });
    for (const banner_at of [undefined, 'soon', 7]) expect(profileOfRow({ ...row, banner_at }, ORIGIN)).toMatchObject({ bannerSet: false, bannerUrl: null });
    // The removed banner columns are no field of the profile.
    const own = profileOfRow({ ...row, banner: 'custom', banner_file: { ext: 'png', v: 1 } }, ORIGIN)!;
    for (const key of ['banner', 'bannerChoice', 'bannerUpload', 'bannerFile']) expect(key in own, key).toBe(false);
  });

  it('never carries the banned flag', () => {
    expect(profileOfRow({ ...PROFILE_ROW, banned: true })).not.toHaveProperty('banned');
  });

  it('drops an avatar off the hosts, a bad country, and a setup or finder of another shape', () => {
    const p = profileOfRow({ ...PROFILE_ROW, avatar_url: 'https://evil.example/a.png', country: 'zz1', setup: [1], finder: { state: 'lost', cm360: 3 } });
    expect(p).toMatchObject({ avatarUrl: null, country: null, setup: null, finder: null });
  });

  it('null without an id, a handle or the flags, or for a time that does not parse', () => {
    expect(profileOfRow(null)).toBeNull();
    expect(profileOfRow({ ...PROFILE_ROW, id: 7 })).toBeNull();
    expect(profileOfRow({ ...PROFILE_ROW, handle: null })).toBeNull();
    expect(profileOfRow({ ...PROFILE_ROW, show_setup: 'yes' })).toBeNull();
    expect(profileOfRow({ ...PROFILE_ROW, created_at: 'soon' })).toBeNull();
    expect(profileOfRow({ ...PROFILE_ROW, handle_changed_at: 'soon' })).toBeNull();
  });

  it('own profile badgeChoice', () => {
    expect(profileOfRow({ ...PROFILE_ROW, badge: 'beta' })?.badgeChoice).toBe('beta');
    expect(profileOfRow({ ...PROFILE_ROW, badge: 'dev' })?.badgeChoice).toBe('dev');
    // None, unknown, or a database before the badges: none.
    for (const badge of [null, undefined, 'nope', 7, 'Beta']) expect(profileOfRow({ ...PROFILE_ROW, badge })?.badgeChoice).toBeNull();
  });

  it('a first handle has no change time', () => {
    expect(profileOfRow({ ...PROFILE_ROW, handle_changed_at: null })?.handleChangedAt).toBeNull();
  });
});

describe('publicProfileOfJson', () => {
  it('maps profile_page with its counts', () => {
    const { id, handle, avatar_url, bio, country, socials, finder, created_at } = PROFILE_ROW;
    const pub = { id, handle, avatar_url, bio, country, socials, setup: null, finder, created_at };
    expect(publicProfileOfJson({ ...pub, runs: 3, played_ms: 180000, drills: 3 })).toEqual({
      profile: {
        id: ID,
        handle: 'someone',
        // A provider's picture is no public avatar (publicAvatarOf).
        avatarUrl: null,
        bio: 'hi',
        country: 'se',
        socials: { twitch: 'someone' },
        setup: null,
        finder: { state: 'found', cm360: 34 },
        createdAt: '2026-11-01T00:00:00.000Z',
        supporter: false,
        supporterTier: 0,
        nameColour: null,
        banner: null,
      },
      runs: 3,
      playedMs: 180000,
      drills: 3,
      badges: [],
    });
  });

  it('profile supporter facts: as profile_page decides them, a colour only of the list and only with supporter', () => {
    const { id, handle, created_at } = PROFILE_ROW;
    const of = (v: Record<string, unknown>) => {
      const p = publicProfileOfJson({ id, handle, created_at, runs: 0, played_ms: 0, drills: 0, ...v })!.profile;
      return [p.supporter, p.supporterTier, p.nameColour];
    };
    expect(of({ supporter: true, supporter_tier: 2, name_colour: 'violet' })).toEqual([true, 2, 'violet']);
    expect(of({ supporter: false, supporter_tier: 3, name_colour: null })).toEqual([false, 3, null]);
    // A colour sent without supporter is not shown; an unknown colour is none.
    expect(of({ supporter: false, supporter_tier: 1, name_colour: 'violet' })).toEqual([false, 1, null]);
    expect(of({ supporter: true, supporter_tier: 1, name_colour: 'red' })).toEqual([true, 1, null]);
    // Off-list tiers and a supporter that is not true read as none; so does a database before the keys.
    expect(of({ supporter: 'yes', supporter_tier: 4 })).toEqual([false, 0, null]);
    expect(of({ supporter_tier: '2' })).toEqual([false, 0, null]);
    expect(of({})).toEqual([false, 0, null]);
  });

  it('profile banner: profile_page\'s path for this player as a URL under the project\'s origin; anything else none', () => {
    const { id, handle, created_at } = PROFILE_ROW;
    const of = (v: Record<string, unknown>, origin: string | null = ORIGIN) =>
      publicProfileOfJson({ id, handle, created_at, runs: 0, played_ms: 0, drills: 0, supporter: true, ...v }, origin)!.profile;
    expect(of({ banner: `${ID}/banner.webp?v=17` }).banner).toBe(storageBannerUrl(ORIGIN, ID, 'webp', 17));
    expect(of({ banner: `${ID}/banner.jpg?v=17` }).banner).toBe(storageBannerUrl(ORIGIN, ID, 'jpg', 17));
    // The removed choice and file keys, another player's path, a path of another shape, no origin: none.
    expect(of({ banner: 'custom', banner_file: { ext: 'png', v: 1 } }).banner).toBeNull();
    expect(of({ banner: `${RUN}/banner.webp?v=17` }).banner).toBeNull();
    expect(of({ banner: `${ID}/banner.png?v=17` }).banner).toBeNull();
    expect(of({ banner: `${ID}/banner.jpeg?v=17` }).banner).toBeNull();
    expect(of({ banner: `${RUN}/banner.jpg?v=17` }).banner).toBeNull();
    expect(of({ banner: `${ID}/banner.webp?v=17` }, null).banner).toBeNull();
    expect(of({}).banner).toBeNull();
    expect('bannerFile' in of({ banner_file: { ext: 'png', v: 1 } })).toBe(false);
  });

  it('profile badges: dropped when unreadable, sorted, missing → []', () => {
    const { id, handle, created_at } = PROFILE_ROW;
    const badges = (v: unknown) => publicProfileOfJson({ id, handle, created_at, runs: 0, played_ms: 0, drills: 0, badges: v })?.badges;
    const first = { id: 'first', at: '2026-12-04T12:00:00+00:00', backfill: true, boards: [{ drill: 'gridshot', duration_ms: 30000 }, { drill: 'clusters', duration_ms: 120000 }] };
    const beta = { id: 'beta', at: '2026-12-05T01:02:03.456789+00:00', backfill: false, boards: [] };
    // Out of order in: rarest first out; times as toISOString writes them; boards camel-cased.
    expect(badges([beta, first])).toEqual([
      { id: 'first', at: '2026-12-04T12:00:00.000Z', backfill: true, boards: [{ drill: 'gridshot', durationMs: 30000 }, { drill: 'clusters', durationMs: 120000 }] },
      { id: 'beta', at: '2026-12-05T01:02:03.456Z', backfill: false, boards: [] },
    ]);
    // An unknown id, a bad time, an unknown board, or no entry at all is dropped; the rest stays.
    for (const bad of [{ ...first, id: 'nope' }, { ...first, at: 'soon' }, { ...first, boards: [{ drill: 'gridshot', duration_ms: 45000 }] }, { ...first, boards: null }, { ...first, backfill: 'yes' }, null, 'first']) {
      expect(badges([bad, beta])?.map((b) => b.id)).toEqual(['beta']);
    }
    // A database before the badges, or a value that is no list: none.
    expect(badges(undefined)).toEqual([]);
    expect(badges(null)).toEqual([]);
    expect(badges({ first })).toEqual([]);
  });

  it('profile badges: the supporter entry keeps its tier (1 to 3); off the list or missing, no tier; other entries never carry one', () => {
    const { id, handle, created_at } = PROFILE_ROW;
    const badges = (v: unknown) => publicProfileOfJson({ id, handle, created_at, runs: 0, played_ms: 0, drills: 0, badges: v })?.badges;
    const supporter = { id: 'supporter', at: '2026-12-05T00:00:00+00:00', backfill: false, boards: [] };
    for (const tier of [1, 2, 3] as const) expect(badges([{ ...supporter, tier }])).toEqual([{ id: 'supporter', at: '2026-12-05T00:00:00.000Z', backfill: false, boards: [], tier }]);
    // A database before the tiers (no key), or a tier off the list: the badge still reads, with none (drawn as the first).
    for (const tier of [undefined, null, 0, 4, '2', 1.5]) expect(badges([{ ...supporter, tier }])).toEqual([{ id: 'supporter', at: '2026-12-05T00:00:00.000Z', backfill: false, boards: [] }]);
    expect(badges([{ id: 'beta', at: '2026-12-05T00:00:00+00:00', backfill: false, boards: [], tier: 2 }])).toEqual([{ id: 'beta', at: '2026-12-05T00:00:00.000Z', backfill: false, boards: [] }]);
  });

  it('null for null or counts that are no numbers', () => {
    expect(publicProfileOfJson(null)).toBeNull();
    expect(publicProfileOfJson({ ...PROFILE_ROW, runs: '3', played_ms: 0, drills: 0 })).toBeNull();
  });
});

describe('runs', () => {
  const ROW = { id: RUN, data: { ...summary(), at: '2026-01-01T00:00:01+00:00' }, verified: true, held: false, log_path: `${ID}/${RUN}.avl.gz`, updated_at: '2026-12-04T06:00:00.123456+00:00' };

  it('a run row maps through parseRunSummary, its time re-serialised', () => {
    expect(runRowOf(ROW)).toEqual({ summary: summary(), verified: true, held: false, logPath: `${ID}/${RUN}.avl.gz` });
  });

  it('a run row with a broken data maps to null', () => {
    expect(runRowOf({ ...ROW, data: { ...summary(), score: 'lots' } })).toBeNull();
    expect(runRowOf({ ...ROW, data: { ...summary(), at: 'yesterday' } })).toBeNull();
    expect(runRowOf({ ...ROW, data: null })).toBeNull();
    expect(runRowOf({ ...ROW, verified: null })).toBeNull();
    expect(runRowOf({ ...ROW, log_path: 3 })).toBeNull();
  });

  it('rowOfRun then runRowOf round-trips', () => {
    const row = { summary: summary({ drill: 'clusters', durationMs: 120000, endedAtMs: 90000.25, total: 150 }), verified: true, held: true, logPath: 'a/b.avl.gz' };
    expect(runRowOf(rowOfRun(ID, row))).toEqual(row);
    const plain = { summary: summary(), verified: false, held: false, logPath: null };
    expect(runRowOf(rowOfRun(ID, plain))).toEqual(plain);
  });

  it('rowOfRun fills the columns of public.runs, played_ms a whole number', () => {
    const row = rowOfRun(ID, { summary: summary({ drill: 'clusters', durationMs: 120000, endedAtMs: 90000.6 }), verified: false, held: false, logPath: null });
    expect(row).toMatchObject({
      user_id: ID,
      id: RUN,
      at: '2026-01-01T00:00:01.000Z',
      drill: 'clusters',
      duration_ms: 120000,
      played_ms: 90001,
      score: 101,
      accuracy: 10 / 12,
      cm360: 30,
      verified: false,
      held: false,
      log_path: null,
    });
    expect(rowOfRun(ID, { summary: summary(), verified: false, held: false, logPath: null }).played_ms).toBe(30000);
  });
});

describe('docs', () => {
  it('a docs row maps, its change time re-serialised', () => {
    expect(docOf({ kind: 'preset', id: 'p1', data: { name: 'one' }, changed_at: '2026-01-02T00:00:00+00:00', deleted: false, updated_at: 'x' })).toEqual({
      kind: 'preset',
      id: 'p1',
      data: { name: 'one' },
      changedAt: '2026-01-02T00:00:00.000Z',
      deleted: false,
    });
  });

  it('a tombstone is stored with empty data and read back with none', () => {
    const tomb = { kind: 'preset', id: 'p1', data: null, changedAt: '2026-01-03T00:00:00.000Z', deleted: true } as const;
    const row = rowOfDoc(ID, tomb);
    expect(row).toEqual({ user_id: ID, kind: 'preset', id: 'p1', data: {}, changed_at: '2026-01-03T00:00:00.000Z', deleted: true });
    expect(docOf(row)).toEqual(tomb);
  });

  it('null for an unknown kind, an empty id or a time that does not parse', () => {
    const ok = { kind: 'preset', id: 'p1', data: {}, changed_at: '2026-01-02T00:00:00+00:00', deleted: false };
    expect(docOf(ok)).not.toBeNull();
    expect(docOf({ ...ok, kind: 'other' })).toBeNull();
    expect(docOf({ ...ok, id: '' })).toBeNull();
    expect(docOf({ ...ok, id: 'a|b' })).toBeNull();
    expect(docOf({ ...ok, changed_at: 'later' })).toBeNull();
    expect(docOf({ ...ok, deleted: 'no' })).toBeNull();
  });
});

describe('public reads', () => {
  const BOARD = { rank: 2, total: 9, user_id: ID, handle: 'someone', avatar_url: null, country: 'se', run_id: RUN, score: 101, accuracy: 0.5, cm360: 30, at: '2026-01-01T00:00:01.5+00:00', has_log: true };

  it('a board row', () => {
    expect(boardRowOf(BOARD)).toEqual({ rank: 2, userId: ID, handle: 'someone', avatarUrl: null, country: 'se', runId: RUN, score: 101, accuracy: 0.5, cm360: 30, at: '2026-01-01T00:00:01.500Z', hasLog: true, badge: null, nameColour: null, badgeTier: null });
    expect(boardRowOf({ ...BOARD, rank: '2' })).toBeNull();
    expect(boardRowOf({ ...BOARD, at: 'then' })).toBeNull();
  });

  it('board row badge: known id, unknown → null, missing → null', () => {
    expect(boardRowOf({ ...BOARD, badge: 'podium' })?.badge).toBe('podium');
    expect(boardRowOf({ ...BOARD, badge: 'dev' })?.badge).toBe('dev');
    // a removed badge (top10) reads as none, like any unknown id
    for (const badge of [null, 'nope', 7, 'Podium', 'top10']) expect(boardRowOf({ ...BOARD, badge })?.badge).toBeNull();
    // A database before the badges has no column: the row still reads.
    expect(boardRowOf(BOARD)?.badge).toBeNull();
  });

  it('board row badge tier: 1 to 3 only when the badge is supporter; a supporter with none or one off the list is the first', () => {
    for (const badge_tier of [1, 2, 3]) expect(boardRowOf({ ...BOARD, badge: 'supporter', badge_tier })?.badgeTier).toBe(badge_tier);
    for (const badge_tier of [undefined, null, 0, 4, '2']) expect(boardRowOf({ ...BOARD, badge: 'supporter', badge_tier })?.badgeTier).toBe(1);
    for (const badge of ['beta', 'dev', null, 'nope']) expect(boardRowOf({ ...BOARD, badge, badge_tier: 2 })?.badgeTier).toBeNull();
    expect(boardRowOf(BOARD)?.badgeTier).toBeNull();
  });

  it('board row name colour: known id, unknown → null, missing → null', () => {
    expect(boardRowOf({ ...BOARD, name_colour: 'gold' })?.nameColour).toBe('gold');
    for (const name_colour of [null, 'nope', 7, 'Gold']) expect(boardRowOf({ ...BOARD, name_colour })?.nameColour).toBeNull();
    // A database before the column, or a daily's row: the row still reads, with none.
    expect(boardRowOf(BOARD)?.nameColour).toBeNull();
  });

  it('a season row: month yyyy-mm-01 becomes yyyy-mm; a board, a place 1 to 3, a player and a finite score', () => {
    const row = { month: '2026-12-01', drill: 'gridshot', duration_ms: 30000, rank: 1, user_id: ID, handle: 'someone', avatar_url: null, score: 512.5 };
    expect(seasonRowOf(row)).toEqual({ month: '2026-12', board: { drill: 'gridshot', durationMs: 30000 }, rank: 1, userId: ID, handle: 'someone', avatarUrl: null, score: 512.5 });
    const bad = [
      { ...row, month: '2026-12-02' },
      { ...row, month: '2026-12' },
      { ...row, month: '2026-13-01' },
      { ...row, month: '2026-00-01' },
      { ...row, month: '2026-11-01' },
      { ...row, drill: 'nope' },
      { ...row, duration_ms: 45000 },
      { ...row, rank: 4 },
      { ...row, rank: 0 },
      { ...row, user_id: 'not-a-uuid' },
      { ...row, score: Infinity },
      { ...row, score: '9' },
      { ...row, handle: 3 },
      null,
      'x',
    ];
    for (const b of bad) expect(seasonRowOf(b)).toBeNull();
  });

  it('a season row maps its avatar as a board row does: a storage avatar only under the origin', () => {
    const origin = 'https://abc.supabase.co';
    const row = { month: '2026-12-01', drill: 'gridshot', duration_ms: 30000, rank: 2, user_id: ID, handle: 'someone', score: 1 };
    const stored = `${origin}/storage/v1/object/public/avatars/${ID}/avatar.webp?v=1`;
    expect(seasonRowOf({ ...row, avatar_url: stored }, origin)?.avatarUrl).toBe(stored);
    expect(seasonRowOf({ ...row, avatar_url: stored }, 'https://other.supabase.co')?.avatarUrl).toBe(boardRowOf({ ...BOARD, avatar_url: stored }, 'https://other.supabase.co')?.avatarUrl);
    expect(seasonRowOf({ ...row, avatar_url: AVATAR })?.avatarUrl).toBeNull();
  });

  it('a bests row, on a board only', () => {
    const row = { drill: 'gridshot', duration_ms: 30000, rank: 1, total: 4, run_id: RUN, score: 9, accuracy: 1, cm360: 30, at: '2026-01-01T00:00:00+00:00', has_log: false };
    expect(bestRowOf(row)).toEqual({ board: { drill: 'gridshot', durationMs: 30000 }, rank: 1, total: 4, runId: RUN, score: 9, accuracy: 1, cm360: 30, at: '2026-01-01T00:00:00.000Z', hasLog: false });
    expect(bestRowOf({ ...row, duration_ms: 45000 })).toBeNull();
  });

  it('a recent row', () => {
    const row = { run_id: RUN, drill: 'flicks', duration_ms: 60000, score: 9, accuracy: 1, cm360: 30, at: '2026-01-01T00:00:00+00:00', has_log: false, held: true };
    expect(recentRowOf(row)).toEqual({ runId: RUN, board: { drill: 'flicks', durationMs: 60000 }, score: 9, accuracy: 1, cm360: 30, at: '2026-01-01T00:00:00.000Z', hasLog: false, held: true });
  });

  it('a series point: a finite score and a readable time', () => {
    expect(seriesPointOf({ score: 12.5, at: '2026-01-01T00:00:00.123456+00:00' })).toEqual({ score: 12.5, at: '2026-01-01T00:00:00.123Z' });
    for (const bad of [{ score: 'x', at: '2026-01-01T00:00:00+00:00' }, { score: 1, at: 'nope' }, { score: Infinity, at: '2026-01-01T00:00:00+00:00' }, null]) expect(seriesPointOf(bad)).toBeNull();
  });

  it('a public run, its summary through parseRunSummary', () => {
    const v = { handle: 'someone', data: { ...summary(), at: '2026-01-01T00:00:01+00:00' }, log_path: null };
    expect(publicRunOf(ID, v)).toEqual({ userId: ID, handle: 'someone', avatarUrl: null, country: null, summary: summary(), logPath: null });
    expect(publicRunOf(ID, { ...v, data: {} })).toBeNull();
    // A hidden setup: public_run leaves its fields out, and HIDDEN_SETUP stands in. Avatar and country as profile_page's.
    const { mouseId, mouseName, dpi, gameId, ...rest } = { ...summary(), at: '2026-01-01T00:00:01+00:00' };
    void [mouseId, mouseName, dpi, gameId];
    const origin = 'https://abc.supabase.co';
    const avatar = `${origin}/storage/v1/object/public/avatars/${ID}/avatar.webp?v=1`;
    expect(publicRunOf(ID, { ...v, data: rest, avatar_url: avatar, country: 'se' }, origin)).toEqual({
      userId: ID,
      handle: 'someone',
      avatarUrl: avatar,
      country: 'se',
      summary: { ...summary(), mouseId: '', mouseName: '', dpi: 0, gameId: null },
      logPath: null,
    });
    expect(publicRunOf(ID, { ...v, avatar_url: 'https://evil.example/a.png', country: 'SWE' })).toMatchObject({ avatarUrl: null, country: null });
    expect(publicRunOf(ID, null)).toBeNull();
  });

  it('public reads show only this project\'s storage avatars', () => {
    const ORIGIN = 'https://abcdefghijklmnopqrst.supabase.co';
    const DISCORD = 'https://cdn.discordapp.com/avatars/412345678901234567/ab12.png';
    // The dot segment resolves into the bucket's path on Discord's host (WHATWG parsing): still Discord's.
    const CRAFTED = `https://cdn.discordapp.com/storage/v1/object/public/x/../avatars/${ID}/avatar.webp`;
    const OWN = `${ORIGIN}/storage/v1/object/public/avatars/${ID}/avatar.webp?v=1`;
    const { id, handle, created_at } = PROFILE_ROW;
    const reads = (avatar_url: string) => [
      publicProfileOfJson({ id, handle, created_at, avatar_url, runs: 0, played_ms: 0, drills: 0 }, ORIGIN)?.profile.avatarUrl,
      boardRowOf({ rank: 1, user_id: ID, handle: 'someone', avatar_url, country: null, run_id: RUN, score: 1, accuracy: 1, cm360: 30, at: '2026-01-01T00:00:00+00:00', has_log: false }, ORIGIN)?.avatarUrl,
      seasonRowOf({ month: '2026-12-01', drill: 'gridshot', duration_ms: 30000, rank: 1, user_id: ID, handle: 'someone', avatar_url, score: 1 }, ORIGIN)?.avatarUrl,
      publicRunOf(ID, { handle: 'someone', avatar_url, data: { ...summary(), at: '2026-01-01T00:00:01+00:00' }, log_path: null }, ORIGIN)?.avatarUrl,
    ];
    expect(reads(DISCORD)).toEqual([null, null, null, null]);
    expect(reads(CRAFTED)).toEqual([null, null, null, null]);
    expect(reads(OWN)).toEqual([OWN, OWN, OWN, OWN]);
    // Another project's storage, or none given: none.
    expect(publicAvatarOf(OWN, 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co')).toBeNull();
    expect(publicAvatarOf(OWN, null)).toBeNull();
    expect(publicAvatarOf(42, ORIGIN)).toBeNull();
    // The player's own row keeps the provider's picture, for the browser to copy.
    expect(profileOfRow({ ...PROFILE_ROW, avatar_url: DISCORD }, ORIGIN)).toMatchObject({ avatarUrl: DISCORD, avatarCustom: false });
  });
});

describe('session and avatars', () => {
  it('a session user is its id and avatar, never the email', () => {
    const user = { id: ID, email: 'me@example.com', user_metadata: { avatar_url: 'https://CDN.discordapp.com:443/avatars/1/a.png', email: 'me@example.com', full_name: 'Me' } };
    const u = sessionUserOf(user);
    expect(u).toEqual({ id: ID, avatarUrl: AVATAR, provider: null });
    expect(JSON.stringify(u)).not.toContain('example.com');
  });

  it('an avatar off the hosts is null', () => {
    expect(sessionUserOf({ id: ID, user_metadata: { avatar_url: 'https://evil.example/a.png' } })).toEqual({ id: ID, avatarUrl: null, provider: null });
    expect(sessionUserOf({ id: ID })).toEqual({ id: ID, avatarUrl: null, provider: null });
  });

  it('an x avatar is the 400 px picture, and only on pbs.twimg.com', () => {
    const x = (avatar_url: string) => sessionUserOf({ id: ID, user_metadata: { avatar_url } })?.avatarUrl;
    expect(x('https://pbs.twimg.com/profile_images/123/abc_normal.jpg')).toBe('https://pbs.twimg.com/profile_images/123/abc_400x400.jpg');
    expect(x('https://pbs.twimg.com/profile_images/123/abc.png')).toBe('https://pbs.twimg.com/profile_images/123/abc.png');
    expect(x('https://evil.example/a_normal.jpg')).toBeNull();
  });

  it('the provider comes from app_metadata.provider: discord, google, x (twitter is x), else null', () => {
    const p = (provider: unknown) => sessionUserOf({ id: ID, app_metadata: { provider } })?.provider;
    expect(p('discord')).toBe('discord');
    expect(p('google')).toBe('google');
    expect(p('x')).toBe('x');
    expect(p('twitter')).toBe('x');
    expect(p('github')).toBeNull();
    expect(p(7)).toBeNull();
    expect(sessionUserOf({ id: ID })?.provider).toBeNull();
    expect(sessionUserOf({ id: ID, user_metadata: { provider: 'discord' } })?.provider).toBeNull();
  });

  it('avatarOf takes a storage avatar of the given origin only', () => {
    const origin = 'https://abcdefghijklmnopqrst.supabase.co';
    const url = `${origin}/storage/v1/object/public/avatars/${ID}/avatar.webp?v=1764900000000`;
    expect(avatarOf(url, origin)).toBe(url);
    expect(avatarOf(url, 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co')).toBeNull();
    expect(avatarOf(url, null)).toBeNull();
    expect(avatarOf(url)).toBeNull();
    expect(avatarOf(AVATAR, origin)).toBe(AVATAR);
  });

  it('profile rows carry avatarCustom (a storage avatar of the origin) and avatarHidden', () => {
    const origin = 'https://abcdefghijklmnopqrst.supabase.co';
    const url = `${origin}/storage/v1/object/public/avatars/${ID}/avatar.jpg?v=5`;
    expect(profileOfRow(PROFILE_ROW, origin)).toMatchObject({ avatarUrl: AVATAR, avatarCustom: false, avatarHidden: false });
    expect(profileOfRow({ ...PROFILE_ROW, avatar_url: url, avatar_hidden: true }, origin)).toMatchObject({ avatarUrl: url, avatarCustom: true, avatarHidden: true });
    expect(profileOfRow({ ...PROFILE_ROW, avatar_url: url })).toMatchObject({ avatarUrl: null, avatarCustom: false });
    expect(publicProfileOfJson({ ...PROFILE_ROW, avatar_url: url, runs: 0, played_ms: 0, drills: 0 }, origin)?.profile.avatarUrl).toBe(url);
  });

  it('avatarOf normalises to the URL href', () => {
    expect(avatarOf('https://CDN.discordapp.com:443/avatars/1/a.png')).toBe(AVATAR);
    expect(avatarOf('http://cdn.discordapp.com/a.png')).toBeNull();
    expect(avatarOf(42)).toBeNull();
  });
});

describe('errorOf', () => {
  it('maps database errors', () => {
    expect(errorOf({ code: '23505', message: 'duplicate key value violates unique constraint "profiles_handle_key"' })).toBe('taken');
    expect(errorOf({ code: '23514', message: 'new row violates check constraint' })).toBe('invalid');
    for (const code of ['22P02', '22003', '22001', '22021', '22007', '23502']) expect(errorOf({ code, message: 'refused' })).toBe('invalid');
    for (const code of ['42501', '40001', '40P01', '53100', '53300', '57014', '08006', 'PGRST301', 'XX000']) expect(errorOf({ code, message: 'x' })).toBe('failed');
    expect(errorOf({ code: 'P0001', message: 'handle_reserved' })).toBe('taken');
    expect(errorOf({ code: 'P0001', message: 'handle_cooldown' })).toBe('cooldown');
    expect(errorOf({ code: 'P0001', message: 'quota' })).toBe('quota');
    expect(errorOf({ code: 'P0001', message: 'capacity' })).toBe('capacity');
    expect(errorOf({ code: '42501', message: 'permission denied' })).toBe('failed');
    expect(errorOf({ code: 'PGRST116', message: 'no rows' })).toBe('failed');
  });

  it('a request that could not reach the service is offline, as is a browser that says so', () => {
    const unreachable = new Unreachable(new TypeError('Failed to fetch'));
    expect(errorOf(unreachable)).toBe('offline');
    // postgrest answers a rejected fetch with this object, naming the rejection: tagged, or a bare TypeError.
    expect(errorOf({ code: '', message: 'Unreachable: unreachable: Failed to fetch', details: '', hint: '' })).toBe('offline');
    expect(errorOf({ code: '', message: 'TypeError: fetch failed', details: '', hint: '' })).toBe('offline');
    // storage-js wraps it.
    expect(errorOf({ name: 'StorageUnknownError', message: 'Failed to fetch', originalError: unreachable })).toBe('offline');
    expect(errorOf({ name: 'StorageUnknownError', message: 'Failed to fetch', originalError: new TypeError('Failed to fetch') })).toBe('offline');
    expect(errorOf({ name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 })).toBe('offline');
    expect(errorOf({ code: '23505', message: 'dup' }, false)).toBe('offline');
  });

  it('any other TypeError is a fault: failed', () => {
    expect(errorOf(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe('failed');
    expect(errorOf(new Error('TypeError: looks like one'))).toBe('failed');
    expect(errorOf({ name: 'StorageUnknownError', message: 'odd', originalError: new Error('odd') })).toBe('failed');
  });

  it('reaching tags a rejected fetch Unreachable and passes an abort on', async () => {
    const down = reaching(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(down()).rejects.toBeInstanceOf(Unreachable);
    const aborted = reaching(async () => {
      throw new DOMException('stop', 'AbortError');
    });
    await expect(aborted()).rejects.toMatchObject({ name: 'AbortError' });
    const up = reaching(async () => new Response('x', { status: 503 }));
    expect((await up()).status).toBe(503);
  });

  it('timed gives up a request with no answer as offline, and passes the caller\'s own abort on', async () => {
    /** A fetch that answers only when aborted, with the abort. */
    const hang = (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    const slow = reaching(timed(hang, 20));
    const t = performance.now();
    const err = await slow('https://x.test/').catch((e: unknown) => e);
    expect(performance.now() - t).toBeLessThan(1000);
    expect(err).toBeInstanceOf(Unreachable);
    expect(errorOf(err)).toBe('offline');
    const mine = new AbortController();
    const pending = reaching(timed(hang, 10_000))('https://x.test/', { signal: mine.signal });
    mine.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect((await timed(async () => new Response('ok'), 20)('https://x.test/')).status).toBe(200);
    expect(FETCH_TIMEOUT_MS).toBe(30_000);
  });

  it('anything else is failed', () => {
    expect(errorOf(new Error('boom'))).toBe('failed');
    expect(errorOf(null)).toBe('failed');
    expect(errorOf('nope')).toBe('failed');
  });
});

describe('cursors', () => {
  it('round-trips, keeping the timestamp as the database wrote it', () => {
    const at = '2026-12-04T06:00:00.123456+00:00';
    expect(parseCursor(cursorOf(at, RUN))).toEqual({ updatedAt: at, id: RUN });
    expect(parseCursor(cursorOf(at, 'preset:a:b'))).toEqual({ updatedAt: at, id: 'preset:a:b' });
    expect(parseCursor(cursorOf('2026-12-04T06:00:00+00:00', 'x'))).toEqual({ updatedAt: '2026-12-04T06:00:00+00:00', id: 'x' });
  });

  it('splits on the first |, so a stray id holding one still moves the cursor past its row', () => {
    expect(parseCursor(cursorOf('2026-12-04T06:00:00+00:00', 'preset:a|b'))).toEqual({ updatedAt: '2026-12-04T06:00:00+00:00', id: 'preset:a|b' });
  });

  it('garbage gives null', () => {
    for (const c of ['garbage', '', '|', 'x|y', '2026-12-04T06:00:00+00:00|', '2026-13-45|x', 'a|2026-12-04T06:00:00+00:00|x', null]) expect(parseCursor(c)).toBeNull();
  });

  it('refuses an empty id', () => {
    expect(() => cursorOf('2026-12-04T06:00:00+00:00', '')).toThrow();
  });

  it('keysetAfter is the rows after a key in order, its values quoted', () => {
    expect(keysetAfter(['updated_at', 'id'], ['2026-12-04T06:00:00.1+00:00', RUN])).toBe(
      `updated_at.gt."2026-12-04T06:00:00.1+00:00",and(updated_at.eq."2026-12-04T06:00:00.1+00:00",id.gt."${RUN}")`,
    );
    expect(keysetAfter(['a', 'b', 'c'], ['1', 'x,y', 'q"\\'])).toBe('a.gt."1",and(a.eq."1",b.gt."x,y"),and(a.eq."1",b.eq."x,y",c.gt."q\\"\\\\")');
  });
});

describe('the daily', () => {
  // Daily 35 of the 2026-11-01 epoch.
  const DEF = dailyFor('2026-12-05', '2026-11-01')!;
  const TODAY = { ...DEF, seed: 123456 };
  const ROW = { rank: 2, total: 9, user_id: ID, handle: 'someone', avatar_url: null, country: 'se', run_id: RUN, score: 101, accuracy: 0.5, cm360: 30, at: '2026-12-05T10:00:00.5+00:00', has_log: false };
  const STREAK = { best: 4, last_day: 34, last_run: 2 };

  it('dailyTodayOf', () => {
    expect(dailyTodayOf(TODAY)).toEqual(TODAY);
    // Extra keys are left behind.
    expect(dailyTodayOf({ ...TODAY, extra: 1 })).toEqual(TODAY);
    expect(dailyTodayOf({ ...TODAY, seed: 2 ** 32 - 1 })?.seed).toBe(2 ** 32 - 1);
    // Another epoch numbers the same day differently: the picks are the date's, so it still reads.
    expect(dailyTodayOf({ ...TODAY, number: 5 })).toEqual({ ...TODAY, number: 5 });
    const otherTwist = DEF.twist === 'shrinking' ? 'moving' : 'shrinking';
    for (const bad of [
      { ...TODAY, twist: otherTwist },
      { ...TODAY, twist: 'flashlight' },
      { ...TODAY, drill: DEF.drill === 'gridshot' ? 'flicks' : 'gridshot' },
      { ...TODAY, durationMs: DEF.durationMs + 1 },
      { ...TODAY, number: 0 },
      { ...TODAY, number: 1.5 },
      { ...TODAY, seed: -1 },
      { ...TODAY, seed: 2 ** 32 },
      { ...TODAY, seed: '5' },
      { ...TODAY, date: '2026-13-05' },
      { ...TODAY, date: '2026-12-5' },
      { ...TODAY, date: 20261205 },
      null,
      'x',
      [],
    ]) expect(dailyTodayOf(bad)).toBeNull();
  });

  it('dailyDayOf', () => {
    expect(dailyDayOf({ day: 3, rank: 2, total: 40 })).toEqual({ day: 3, rank: 2, total: 40 });
    expect(dailyDayOf({ day: 4, rank: null, total: null })).toEqual({ day: 4, rank: null, total: null });
    for (const bad of [{ day: 0, rank: 1, total: 1 }, { day: 3, rank: 0, total: 1 }, { day: 3, rank: 2, total: 1 }, { day: 3, rank: 1, total: null }, { day: 3, rank: null, total: 4 }, { day: '3', rank: 1, total: 1 }, null, []])
      expect(dailyDayOf(bad)).toBeNull();
  });

  it('dailyMeOf', () => {
    expect(dailyMeOf({ row: null, streak: STREAK })).toEqual({ own: null, streak: { best: 4, lastDay: 34, lastRun: 2 } });
    expect(dailyMeOf({ row: null, streak: { best: 0, last_day: null, last_run: 0 } })).toEqual({ own: null, streak: { best: 0, lastDay: null, lastRun: 0 } });
    expect(dailyMeOf({ row: ROW, streak: STREAK })).toEqual({
      own: { row: { rank: 2, userId: ID, handle: 'someone', avatarUrl: null, country: 'se', runId: RUN, score: 101, accuracy: 0.5, cm360: 30, at: '2026-12-05T10:00:00.500Z', hasLog: false, badge: null, nameColour: null, badgeTier: null }, total: 9 },
      streak: { best: 4, lastDay: 34, lastRun: 2 },
    });
    // daily_me's row carries the name colour (000024), as a board row does.
    expect(dailyMeOf({ row: { ...ROW, name_colour: 'teal' }, streak: STREAK })?.own?.row.nameColour).toBe('teal');
    // A missing streak, a streak that does not read, a row that does not read: null (the read failed, not "not on the board").
    expect(dailyMeOf({ row: null })).toBeNull();
    expect(dailyMeOf({ row: null, streak: null })).toBeNull();
    expect(dailyMeOf({ row: null, streak: { ...STREAK, best: -1 } })).toBeNull();
    expect(dailyMeOf({ row: null, streak: { ...STREAK, last_day: '34' } })).toBeNull();
    expect(dailyMeOf({ row: { ...ROW, at: 'then' }, streak: STREAK })).toBeNull();
    expect(dailyMeOf({ row: { ...ROW, total: null }, streak: STREAK })).toBeNull();
    expect(dailyMeOf({ streak: STREAK })).toBeNull();
    expect(dailyMeOf(null)).toBeNull();
    expect(dailyMeOf([])).toBeNull();
  });
});

describe('rooms', () => {
  const ROOM = '33333333-3333-4333-8333-333333333333';
  const P2 = '44444444-4444-4444-8444-444444444444';
  const settings = resolveRoomSettings({ drill: 'gridshot', durationMs: 30000, twist: 'tiny', match: 'ft3' }, '2026-12-09T00:00:00.000Z') as StoredRoomSettings;
  const T = 1_765_000_000_000; // past 2^31, as every epoch ms is
  const SEED = 4_000_000_000; // past 2^31
  const peek = { code: 'AB2C', settings, players: 2, phase: 'round', public: true, locked: false };
  const member = (id: string, over: Record<string, unknown> = {}) => ({
    user_id: id,
    handle: `h${id.slice(0, 4)}`,
    avatar_url: null,
    ready_at: null,
    watching: false,
    joined_at: T,
    seen_at: T + 5,
    ...over,
  });
  const full = {
    id: ROOM,
    code: 'AB2C',
    host: ID,
    public: true,
    locked: false,
    settings,
    match: 1,
    phase: 'round',
    members: [member(ID, { ready_at: T + 1, name_colour: 'teal' }), member(P2, { handle: null, watching: true })],
    round: { round: 2, match: 1, config: settings.config, seed: SEED, twist: 'tiny', go_at: T + 5000, deadline: T + 55000, roster: [ID, P2], closed: false },
    results: [
      { round: 1, user_id: ID, handle: 'hme', avatar_url: null, status: 'ok', score: 12.5, hits: 10, shots: 12, accuracy: 10 / 12, place: 1, points: 1 },
      { round: 1, user_id: P2, handle: null, avatar_url: null, status: 'void', score: 0, hits: 0, shots: 0, accuracy: 0, place: 2, points: 0 },
    ],
    now: T + 6000,
  };

  it('roomReadOf maps a full member answer', () => {
    expect(roomReadOf(JSON.parse(JSON.stringify(full)))).toEqual({
      kind: 'in',
      state: {
        id: ROOM,
        code: 'AB2C',
        host: ID,
        public: true,
        locked: false,
        settings,
        match: 1,
        phase: 'round',
        members: [
          { userId: ID, handle: `h${ID.slice(0, 4)}`, avatarUrl: null, nameColour: 'teal', readyAt: T + 1, watching: false, joinedAt: T, seenAt: T + 5 },
          { userId: P2, handle: '', avatarUrl: null, nameColour: null, readyAt: null, watching: true, joinedAt: T, seenAt: T + 5 },
        ],
        round: { round: 2, match: 1, config: settings.config, seed: SEED, twist: 'tiny', goAt: T + 5000, deadline: T + 55000, roster: [ID, P2], closed: false },
        results: [
          { round: 1, userId: ID, handle: 'hme', avatarUrl: null, status: 'ok', score: 12.5, hits: 10, shots: 12, accuracy: 10 / 12, place: 1, points: 1 },
          { round: 1, userId: P2, handle: '', avatarUrl: null, status: 'void', score: 0, hits: 0, shots: 0, accuracy: 0, place: 2, points: 0 },
        ],
        now: T + 6000,
      },
    });
    // No round yet, and a seed withheld (not on the roster).
    expect(roomReadOf({ ...full, round: null })).toMatchObject({ kind: 'in', state: { round: null } });
    expect(roomReadOf({ ...full, round: { ...full.round, seed: null } })).toMatchObject({ kind: 'in', state: { round: { seed: null } } });
    // A host gone (deleted) is null.
    expect(roomReadOf({ ...full, host: null })).toMatchObject({ kind: 'in', state: { host: null } });
    // A name colour the app does not know, or none (a database before it), is none; the member still reads.
    for (const name_colour of ['red', 7, undefined]) {
      const v = roomReadOf({ ...full, members: [member(ID, { name_colour })] });
      expect(v).toMatchObject({ kind: 'in', state: { members: [{ userId: ID, nameColour: null }] } });
    }
  });

  it('roomReadOf maps an outside answer', () => {
    expect(roomReadOf({ member: false, kicked: true, peek })).toEqual({ kind: 'outside', kicked: true, peek });
    expect(roomReadOf({ member: false, kicked: false, peek })).toEqual({ kind: 'outside', kicked: false, peek });
    expect(roomReadOf({ member: false, kicked: 'yes', peek })).toBeNull();
    expect(roomReadOf({ member: false, kicked: true, peek: null })).toBeNull();
  });

  it('roomReadOf: null for anything that does not read', () => {
    const config = { ...settings, config: { ...settings.config, durationMs: 31000 } };
    expect(roomReadOf({ ...full, settings: config })).toBeNull();
    expect(roomReadOf({ ...full, phase: 'x' })).toBeNull();
    expect(roomReadOf({ ...full, round: { ...full.round, go_at: String(T + 5000) } })).toBeNull();
    expect(roomReadOf({ ...full, members: [member('not-a-uuid')] })).toBeNull();
    expect(roomReadOf({ ...full, round: { ...full.round, roster: ['not-a-uuid'] } })).toBeNull();
    expect(roomReadOf({ ...full, round: { ...full.round, seed: 2 ** 32 } })).toBeNull();
    expect(roomReadOf({ ...full, round: { ...full.round, twist: 'nope' } })).toBeNull();
    expect(roomReadOf({ ...full, results: [{ ...full.results[0], status: 'won' }] })).toBeNull();
    expect(roomReadOf({ ...full, results: [{ ...full.results[0], score: Infinity }] })).toBeNull();
    expect(roomReadOf({ ...full, now: null })).toBeNull();
    expect(roomReadOf({ ...full, match: 0 })).toBeNull();
    expect(roomReadOf({ ...full, host: 'me' })).toBeNull();
    expect(roomReadOf({ error: 'too_fast' })).toBeNull();
    expect(roomReadOf(null)).toBeNull();
    expect(roomReadOf([])).toBeNull();
  });

  it('roomPeekOf and roomPeeksOf accept and refuse alike', () => {
    expect(roomPeekOf(JSON.parse(JSON.stringify(peek)))).toEqual(peek);
    const bad = [
      { ...peek, settings: { ...settings, match: 'bo5' } },
      { ...peek, phase: 'x' },
      { ...peek, players: -1 },
      { ...peek, players: 1.5 },
      { ...peek, public: 'yes' },
      { ...peek, code: 7 },
      null,
    ];
    for (const b of bad) {
      expect(roomPeekOf(b)).toBeNull();
      expect(roomPeeksOf([peek, b])).toEqual([peek]);
    }
    expect(roomPeeksOf([])).toEqual([]);
    expect(roomPeeksOf(null)).toBeNull();
    expect(roomPeeksOf({ 0: peek })).toBeNull();
  });
});
