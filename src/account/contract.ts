// The behaviour every Backend must share, as vitest cases: the fake runs them in the unit suite and
// the Supabase adapter against the real project (Task 24). Each case gets a fresh rig, starts signed
// out and uses fresh handles, so the suite can run against a shared database.

import { describe, expect, it, vi, type TestContext } from 'vitest';
import { RULES_VERSION, replay } from '../sim';
import type { RunSummary } from '../store';
import { overlapCursor, type Backend, type Doc, type Page, type Res } from './backend';
import { DOC_BYTES_MAX, RUN_MS_MAX, clientAllowance, jsonbBytes } from './fake/limits';
import { PAGE_SIZE, isBoard, type Board } from './boards';
import { gunzipCapped, gzip } from './gzip';
import { FIRST_SEASON, PERIODS, periodStart } from './periods';
import { BADGES, BETA_BEFORE, isBadgeId } from './badges';
import { NAME_COLOURS } from './nameColours';
import { HOLD_OVER_TOP } from './plausibility';
import { humanRun, humanRunUnder, jpegOf, pngOf, runCfg, scriptedSwitchFlickRun, summaryFor, underTop, webpOf, webpXOf } from './testing';
import { MAX_LOG_BYTES, decodeLog, encodeLog } from './wire';
import { easternDay } from '../time/eastern';
import { dailyConfig, dailyFor, epochOf, easternDate, type DailyToday } from '../daily/def';
import { ROUND_LEAD_MS } from '../rooms/constants';
import type { RoomSettingsInput } from '../rooms/settings';
import type { RoomState } from '../rooms/state';

/**
 * Each call of `rig()` gives two fresh players with no data (no profile, runs, docs, submissions or
 * avatar), signed out. Outside a browser there is no createImageBitmap, so an avatar upload is held
 * to its header's rule alone before the server's check.
 */
export interface ContractRig {
  backend: Backend;
  /** Signs in as one of two distinct players. */
  signInAs(n: 1 | 2): Promise<void>;
  signOut(): Promise<void>;
  /** Moves the backend's clock on: the fake skips ahead, a real backend waits. */
  elapse(ms: number): Promise<void>;
  /**
   * Sets player `n`'s supporter time as the owner's grants would leave their profile: ending `days`
   * days from now (0 or less: already lapsed), with `months` months ever, and the supporter badge
   * once the months reach 1 (kept after). The player has a profile.
   */
  supporter(n: 1 | 2, days: number, months: number): Promise<void>;
}

/** A handle no earlier run of the suite used. */
function freshHandle(): string {
  return `t_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

function runOf(i: number, over: Partial<RunSummary> = {}): RunSummary {
  return {
    id: crypto.randomUUID(),
    at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(),
    drill: 'gridshot',
    durationMs: 30000,
    seed: i,
    score: 100 + i,
    hits: 10,
    shots: 12,
    accuracy: 10 / 12,
    mouseId: 'mouse-1',
    mouseName: 'Mouse',
    dpi: 800,
    cm360: 30,
    gameId: null,
    raw: true,
    rules: RULES_VERSION,
    ...over,
  };
}

const ROOM_GRID: RoomSettingsInput = { drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' };
const ROOM_ARCADE: RoomSettingsInput = { ...ROOM_GRID, arcade: { win: 'score' } };

const GRID30: Board = { drill: 'gridshot', durationMs: 30000 };
const GRID15: Board = { drill: 'gridshot', durationMs: 15000 };

function docOf(kind: Doc['kind'], id: string, changedAt: string, data: unknown, deleted = false): Doc {
  return { kind, id, data, changedAt, deleted };
}

function data<T>(r: Res<T, string>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r.data;
}

/** Every row of a pull, paging until an empty page; also the number of non-empty pages. */
async function pullAll<T>(pull: (cursor: string | null) => Promise<Res<Page<T>>>): Promise<{ rows: T[]; pages: number }> {
  const rows: T[] = [];
  let cursor: string | null = null;
  for (let pages = 0; pages < 100; pages++) {
    const page: Page<T> = data(await pull(cursor));
    if (page.rows.length === 0) return { rows, pages };
    expect(page.rows.length).toBeLessThanOrEqual(1000);
    rows.push(...page.rows);
    cursor = page.cursor;
  }
  throw new Error('pull did not end');
}

/** Signs in as player `n` and claims a fresh handle unless they have one: a player pushes runs and docs only with a profile. */
async function ready(r: ContractRig, n: 1 | 2): Promise<void> {
  await r.signInAs(n);
  if (data(await r.backend.ownProfile()) === null) data(await r.backend.claimHandle(freshHandle()));
}

/**
 * The contract's cases for `name`. `skip` names cases a backend cannot run, by title, each with the
 * reason (the live suite skips the one that needs 20000 rows): they show as skipped, with the reason.
 */
export function backendContract(name: string, rig: () => Promise<ContractRig>, skip: Readonly<Record<string, string>> = {}): void {
  const titles = new Set<string>();
  const check = (title: string, fn: (ctx: TestContext) => Promise<void>, timeout?: number) => {
    titles.add(title);
    if (title in skip) it.skip(`${title} (skipped: ${skip[title]})`, fn);
    else it(title, fn, timeout);
  };
  describe(`backend contract: ${name}`, () => {
    check('signed out reads no private data', async () => {
      const r = await rig();
      const b = r.backend;
      await r.signInAs(1);
      data(await b.claimHandle(freshHandle()));
      data(await b.pushRuns([runOf(1)]));
      data(await b.pushDocs([docOf('settings', 'settings', new Date().toISOString(), { a: 1 })]));
      await r.signOut();

      expect(await b.session()).toBeNull();
      const own = await b.ownProfile();
      expect(!own.ok || own.data === null).toBe(true);
      const runs = await b.pullRuns(null);
      expect(!runs.ok || runs.data.rows.length === 0).toBe(true);
      const docs = await b.pullDocs(null);
      expect(!docs.ok || docs.data.rows.length === 0).toBe(true);
    });

    check('claims a handle', async () => {
      const r = await rig();
      const b = r.backend;
      const h = freshHandle();
      await r.signInAs(1);
      const me = await b.session();
      const p = data(await b.claimHandle(h));
      expect(p.id).toBe(me?.id);
      expect(p.handle).toBe(h);
      expect(p.handleChangedAt).toBeNull();
      expect(data(await b.ownProfile())?.handle).toBe(h);

      await r.signInAs(2);
      expect(await b.claimHandle(h)).toEqual({ ok: false, error: 'taken' });
      expect(await b.claimHandle('ab')).toEqual({ ok: false, error: 'invalid' });
      expect(await b.claimHandle('admin')).toEqual({ ok: false, error: 'taken' });
      expect(data(await b.ownProfile())).toBeNull();

      await r.signInAs(1);
      expect((await b.claimHandle(freshHandle())).ok).toBe(false);
      expect(data(await b.ownProfile())?.handle).toBe(h);
    });

    check('updates a profile', async () => {
      const r = await rig();
      const b = r.backend;
      await r.signInAs(1);
      data(await b.claimHandle(freshHandle()));
      // `bogus` is no platform and `x` takes at most 15 characters: both are dropped.
      const socials = { twitch: 'someone', website: 'https://example.com/', bogus: 'y', x: 'a'.repeat(16) };
      const p = data(await b.updateProfile({ bio: 'hello there', country: 'se', socials }));
      expect(p.bio).toBe('hello there');
      expect(p.country).toBe('se');
      expect(p.socials).toEqual({ twitch: 'someone', website: 'https://example.com/' });
      expect(data(await b.ownProfile())).toEqual(p);

      expect(await b.updateProfile({ bio: 'a'.repeat(81) })).toEqual({ ok: false, error: 'invalid' });
      expect(await b.updateProfile({ country: 'zz1' })).toEqual({ ok: false, error: 'invalid' });
      expect(data(await b.updateProfile({ bio: 'a'.repeat(80), country: null })).bio).toBe('a'.repeat(80));
      expect(data(await b.ownProfile())?.country).toBeNull();
    });

    check('stores a badge pick: any of the list or null, nothing else', async () => {
      const r = await rig();
      const b = r.backend;
      const h = freshHandle();
      await r.signInAs(1);
      expect(data(await b.claimHandle(h)).badgeChoice).toBeNull();
      for (const badge of [...BADGES.map((x) => x.id), null]) {
        expect(data(await b.updateProfile({ badgeChoice: badge })).badgeChoice).toBe(badge);
        expect(data(await b.ownProfile())?.badgeChoice).toBe(badge);
      }
      data(await b.updateProfile({ badgeChoice: 'beta' }));
      expect(await b.updateProfile({ badgeChoice: 'nope' as never })).toEqual({ ok: false, error: 'invalid' });
      expect(await b.updateProfile({ badgeChoice: 7 as never })).toEqual({ ok: false, error: 'invalid' });
      expect(data(await b.ownProfile())?.badgeChoice).toBe('beta');
      // A fresh player has earned nothing: the pick shows nowhere.
      expect(data(await b.profile(h))?.badges).toEqual([]);
    });

    check('a profile lists the badges it earned and a board row shows the one its player picked', async (ctx) => {
      const r = await rig();
      const b = r.backend;
      // A counted run on gridshot 15 s first, so the board has a row to read.
      await r.signInAs(1);
      const me = data(await b.claimHandle(freshHandle())).id;
      const [ticket] = data(await b.tickets(GRID15, 1));
      const top = data(await b.board(GRID15, null, 1)).rows[0]?.score ?? null;
      const run = humanRunUnder(runCfg(GRID15.drill, GRID15.durationMs, ticket.seed), top, 12);
      if (run === null) return ctx.skip(`every honest run scores past ${HOLD_OVER_TOP} × the board's top of ${top}`);
      await r.elapse(GRID15.durationMs);
      expect(data(await b.submit(summaryFor(run), ticket, await gzip(encodeLog(run.log)!)))).toMatchObject({ status: 'verified' });
      await r.signOut();
      expect(data(await b.board(GRID15, null, 1)).rows.length).toBeGreaterThan(0);
      const rank = new Map(BADGES.map((x, i) => [x.id as string, i]));
      const earned = new Map<string, string[]>();
      const earnedBy = async (handle: string) => {
        const page = data(await b.profile(handle));
        const ids = (page?.badges ?? []).map((x) => x.id as string);
        for (const id of ids) expect(isBadgeId(id)).toBe(true);
        expect(ids.map((id) => rank.get(id)!)).toEqual(ids.map((id) => rank.get(id)!).sort((x, y) => x - y));
        for (const x of page?.badges ?? []) {
          expect(Number.isFinite(Date.parse(x.at))).toBe(true);
          expect(typeof x.backfill).toBe('boolean');
          for (const board of x.boards) expect(isBoard(board)).toBe(true);
        }
        return ids;
      };
      for (const board of [GRID30, GRID15]) {
        for (const row of data(await b.board(board, null, 1)).rows) {
          if (!earned.has(row.userId)) earned.set(row.userId, await earnedBy(row.handle));
          expect(row.badge === null || earned.get(row.userId)!.includes(row.badge)).toBe(true);
          // A tier only on a supporter badge.
          if (row.badge === 'supporter') expect([1, 2, 3]).toContain(row.badgeTier);
          else expect(row.badgeTier).toBeNull();
          // A player who earned none shows none (a badge is opt-in: earning one never shows it).
          if (earned.get(row.userId)!.length === 0) expect(row.badge).toBeNull();
        }
      }
      // The submit awarded the submitter: a new best ranked 1 earns first (whatever the date), and a
      // player who joined in the beta is a beta tester. Neither shows until they pick it.
      const mine = data(await b.boardRank(GRID15, null, me))!.row;
      const mineEarned = await earnedBy(mine.handle);
      const mineFirst = mine.rank === 1;
      const beta = Date.now() < Date.parse(BETA_BEFORE);
      if (mineFirst) expect(mineEarned).toContain('first');
      if (beta) expect(mineEarned).toContain('beta');
      expect([mine.badge, mine.badgeTier]).toEqual([null, null]);
      const pick = mineFirst ? 'first' : beta ? 'beta' : null;
      if (pick !== null) {
        await r.signInAs(1);
        data(await b.updateProfile({ badgeChoice: pick }));
        expect(data(await b.boardRank(GRID15, null, me))!.row).toMatchObject({ badge: pick, badgeTier: null });
      }
    }, 60_000);

    check('the supporter badge carries its tier from the months on the profile, and on a board row only when picked', async (ctx) => {
      const r = await rig();
      const b = r.backend;
      const h = freshHandle();
      await r.signInAs(1);
      const me = data(await b.claimHandle(h)).id;
      const [ticket] = data(await b.tickets(GRID15, 1));
      const top = data(await b.board(GRID15, null, 1)).rows[0]?.score ?? null;
      const run = humanRunUnder(runCfg(GRID15.drill, GRID15.durationMs, ticket.seed), top, 12);
      if (run === null) return ctx.skip(`every honest run scores past ${HOLD_OVER_TOP} × the board's top of ${top}`);
      await r.elapse(GRID15.durationMs);
      expect(data(await b.submit(summaryFor(run), ticket, await gzip(encodeLog(run.log)!)))).toMatchObject({ status: 'verified' });
      const shown = async () => {
        const badge = data(await b.profile(h))!.badges.find((x) => x.id === 'supporter');
        const row = data(await b.boardRank(GRID15, null, me))!.row;
        return { profile: badge === undefined ? null : (badge.tier ?? null), row: [row.badge, row.badgeTier] };
      };
      // The owner's grants give the badge with the months.
      await r.supporter(1, 30, 7);
      expect(await shown()).toEqual({ profile: 2, row: [null, null] });
      await r.signInAs(1);
      data(await b.updateProfile({ badgeChoice: 'supporter' }));
      expect(await shown()).toEqual({ profile: 2, row: ['supporter', 2] });
      // Lapsed: the badge and its tier stay. A revoke that takes the months under 6: the first tier.
      await r.supporter(1, 0, 7);
      expect(await shown()).toEqual({ profile: 2, row: ['supporter', 2] });
      await r.supporter(1, 30, 3);
      expect(await shown()).toEqual({ profile: 1, row: ['supporter', 1] });
      await r.supporter(1, 30, 24);
      expect(await shown()).toEqual({ profile: 3, row: ['supporter', 3] });
      // Another pick: the row shows it, with no tier.
      data(await b.updateProfile({ badgeChoice: null }));
      expect((await shown()).row).toEqual([null, null]);
    }, 60_000);

    check('stores a name colour pick: any of the 12 or null, nothing else; a fresh player is no supporter', async () => {
      const r = await rig();
      const b = r.backend;
      const h = freshHandle();
      await r.signInAs(1);
      const fresh = data(await b.claimHandle(h));
      expect([fresh.nameColourChoice, fresh.supporterUntil, fresh.supporterMonths]).toEqual([null, null, 0]);
      for (const colour of [...NAME_COLOURS.map((c) => c.id), null]) {
        expect(data(await b.updateProfile({ nameColour: colour })).nameColourChoice).toBe(colour);
        expect(data(await b.ownProfile())?.nameColourChoice).toBe(colour);
      }
      data(await b.updateProfile({ nameColour: 'teal' }));
      expect(await b.updateProfile({ nameColour: 'red' as never })).toEqual({ ok: false, error: 'invalid' });
      expect(await b.updateProfile({ nameColour: 7 as never })).toEqual({ ok: false, error: 'invalid' });
      expect(data(await b.ownProfile())?.nameColourChoice).toBe('teal');
      // Stored, never shown: the player is no supporter.
      const page = data(await b.profile(h))!;
      expect([page.profile.supporter, page.profile.supporterTier, page.profile.nameColour]).toEqual([false, 0, null]);
    });

    check('the name colour shows on the profile and the board only while its player is a supporter', async (ctx) => {
      const r = await rig();
      const b = r.backend;
      const h = freshHandle();
      await r.signInAs(1);
      const me = data(await b.claimHandle(h)).id;
      const [ticket] = data(await b.tickets(GRID15, 1));
      const top = data(await b.board(GRID15, null, 1)).rows[0]?.score ?? null;
      const run = humanRunUnder(runCfg(GRID15.drill, GRID15.durationMs, ticket.seed), top, 12);
      if (run === null) return ctx.skip(`every honest run scores past ${HOLD_OVER_TOP} × the board's top of ${top}`);
      await r.elapse(GRID15.durationMs);
      expect(data(await b.submit(summaryFor(run), ticket, await gzip(encodeLog(run.log)!)))).toMatchObject({ status: 'verified' });
      data(await b.updateProfile({ nameColour: 'violet' }));
      await r.signOut();
      const shown = async () => {
        const p = data(await b.profile(h))!.profile;
        const row = data(await b.boardRank(GRID15, null, me))!.row;
        const listed = data(await b.board(GRID15, null, 1)).rows.find((x) => x.userId === me);
        return { supporter: p.supporter, tier: p.supporterTier, profile: p.nameColour, rank: row.nameColour, board: listed?.nameColour ?? null };
      };
      expect(await shown()).toEqual({ supporter: false, tier: 0, profile: null, rank: null, board: null });

      await r.supporter(1, 30, 7);
      const on = await shown();
      expect(on).toMatchObject({ supporter: true, tier: 2, profile: 'violet', rank: 'violet' });
      // On the first page only when the run ranks there.
      if (data(await b.boardRank(GRID15, null, me))!.row.rank <= PAGE_SIZE) expect(on.board).toBe('violet');
      await r.signInAs(1);
      const own = data(await b.ownProfile())!;
      expect([own.nameColourChoice, own.supporterMonths]).toEqual(['violet', 7]);
      expect(Date.parse(own.supporterUntil!)).toBeGreaterThan(Date.now());

      // Lapsed: nothing shows, the badge's tier stays and the pick is kept.
      await r.supporter(1, 0, 7);
      expect(await shown()).toEqual({ supporter: false, tier: 2, profile: null, rank: null, board: null });
      expect(data(await b.ownProfile())?.nameColourChoice).toBe('violet');
    }, 60_000);

    check('a custom avatar: upload shows as the profile\'s own, a second within 30 s is too fast, removal clears it', async () => {
      const r = await rig();
      const b = r.backend;
      await r.signInAs(1);
      const provider = (await b.session())!.avatarUrl;
      const h = freshHandle();
      data(await b.claimHandle(h));
      // The claim stores no picture (the browser copies the provider's afterwards); the session keeps its own.
      expect(data(await b.ownProfile())).toMatchObject({ avatarUrl: null, avatarCustom: false, avatarHidden: false });
      expect(await b.session()).toMatchObject({ avatarUrl: provider });
      // A text file is no image.
      expect(await b.uploadAvatar(new Blob(['not an image'], { type: 'image/png' }))).toEqual({ ok: false, error: 'invalid' });

      const first = data(await b.uploadAvatar(new Blob([new Uint8Array(webpOf(256, 256))], { type: 'image/png' })));
      expect(data(await b.ownProfile())).toMatchObject({ avatarUrl: first.url, avatarCustom: true });
      expect(data(await b.profile(h))?.profile.avatarUrl).toBe(first.url);
      // Signed out, anyone reads the same.
      await r.signOut();
      expect(data(await b.profile(h))?.profile.avatarUrl).toBe(first.url);
      await r.signInAs(1);

      // One upload every 30 s (a removal waits too, so it cannot race the upload).
      expect(await b.uploadAvatar(new Blob([new Uint8Array(webpOf(256, 256))]))).toEqual({ ok: false, error: 'too_fast' });
      expect(await b.removeAvatar()).toEqual({ ok: false, error: 'too_fast' });
      // Replaced by a file of another type.
      await r.elapse(31_000);
      const second = data(await b.uploadAvatar(new Blob([new Uint8Array(jpegOf(256, 256))])));
      expect(second.url).not.toBe(first.url);
      expect(data(await b.ownProfile())).toMatchObject({ avatarUrl: second.url, avatarCustom: true });

      await r.elapse(31_000);
      expect(data(await b.removeAvatar())).toBeNull();
      expect(data(await b.ownProfile())).toMatchObject({ avatarUrl: null, avatarCustom: false });
      expect(data(await b.profile(h))?.profile.avatarUrl).toBeNull();
      // None stored is no error.
      await r.elapse(31_000);
      expect(data(await b.removeAvatar())).toBeNull();

      await r.signOut();
      expect(await b.uploadAvatar(new Blob([new Uint8Array(webpOf(256, 256))]))).toEqual({ ok: false, error: 'failed' });
      expect(await b.removeAvatar()).toEqual({ ok: false, error: 'failed' });
    });

    check('a custom banner: a supporter\'s alone; it shows while they are one, is kept on lapse, and they may still remove it', async () => {
      const r = await rig();
      const b = r.backend;
      await r.signInAs(1);
      const h = freshHandle();
      data(await b.claimHandle(h));
      const banner = () => new Blob([new Uint8Array(webpOf(1500, 500))], { type: 'image/png' });
      expect(data(await b.ownProfile())).toMatchObject({ bannerSet: false, bannerUrl: null, bannerHidden: false });
      expect(data(await b.profile(h))?.profile.banner).toBeNull();
      // No supporter: refused, nothing stored, no slot taken.
      expect(await b.uploadBanner(banner())).toEqual({ ok: false, error: 'not_supporter' });
      expect(data(await b.ownProfile())?.bannerSet).toBe(false);

      await r.supporter(1, 30, 1);
      const first = data(await b.uploadBanner(banner()));
      expect(data(await b.ownProfile())).toMatchObject({ bannerSet: true, bannerUrl: first.url });
      expect(data(await b.profile(h))?.profile.banner).toBe(first.url);
      await r.signOut();
      expect(data(await b.profile(h))?.profile.banner).toBe(first.url);
      await r.signInAs(1);
      // One upload every 30 s; a removal waits too.
      expect(await b.uploadBanner(banner())).toEqual({ ok: false, error: 'too_fast' });
      expect(await b.removeBanner()).toEqual({ ok: false, error: 'too_fast' });

      // Lapsed: it shows nowhere, the file is kept, and no new one goes up.
      await r.supporter(1, 0, 1);
      expect(data(await b.profile(h))?.profile.banner).toBeNull();
      expect(data(await b.ownProfile())).toMatchObject({ bannerSet: true, bannerUrl: first.url });
      await r.elapse(31_000);
      expect(await b.uploadBanner(banner())).toEqual({ ok: false, error: 'not_supporter' });
      // Back: the same banner shows again.
      await r.supporter(1, 30, 2);
      expect(data(await b.profile(h))?.profile.banner).toBe(first.url);
      // A JPEG (a browser that writes no WebP) replaces it, as a JPEG.
      await r.elapse(31_000);
      const jpeg = data(await b.uploadBanner(new Blob([new Uint8Array(jpegOf(1500, 500))], { type: 'image/jpeg' })));
      expect(jpeg.url).not.toBe(first.url);
      expect(data(await b.ownProfile())).toMatchObject({ bannerSet: true, bannerUrl: jpeg.url });
      expect(data(await b.profile(h))?.profile.banner).toBe(jpeg.url);
      await r.elapse(31_000);
      // Lapsed again, the player may still take it down.
      await r.supporter(1, 0, 2);
      expect(data(await b.removeBanner())).toBeNull();
      expect(data(await b.ownProfile())).toMatchObject({ bannerSet: false, bannerUrl: null });
      await r.supporter(1, 30, 3);
      expect(data(await b.profile(h))?.profile.banner).toBeNull();
      await r.elapse(31_000);
      // None stored is no error.
      expect(data(await b.removeBanner())).toBeNull();
    });

    check('a banner upload refuses what is no image, past 1500 × 500 once re-encoded, or animated; signed out it fails', async () => {
      const r = await rig();
      const b = r.backend;
      await r.signInAs(1);
      data(await b.claimHandle(freshHandle()));
      await r.supporter(1, 30, 1);
      const blob = (bytes: Uint8Array | string, type = 'image/webp') => new Blob([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], { type });
      expect(await b.uploadBanner(blob('GIF89a\x01\x00\x01\x00\x00\x00\x00'))).toEqual({ ok: false, error: 'invalid' });
      expect(await b.uploadBanner(blob('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'))).toEqual({ ok: false, error: 'invalid' });
      expect(await b.uploadBanner(blob(new Uint8Array(0)))).toEqual({ ok: false, error: 'invalid' });
      expect(await b.uploadBanner(blob(webpOf(6001, 100)))).toEqual({ ok: false, error: 'too_large' });
      // Outside a browser nothing is re-encoded: the server's rule alone holds what goes up.
      if (typeof createImageBitmap === 'undefined') {
        expect(await b.uploadBanner(blob(webpOf(1501, 500)))).toEqual({ ok: false, error: 'too_large' });
        expect(await b.uploadBanner(blob(webpXOf(100, 30, true)))).toEqual({ ok: false, error: 'invalid' });
        expect(await b.uploadBanner(blob(pngOf(100, 30), 'image/png'))).toEqual({ ok: false, error: 'invalid' });
      }
      expect(data(await b.ownProfile())?.bannerSet).toBe(false);
      await r.signOut();
      expect(await b.uploadBanner(blob(webpOf(100, 30)))).toEqual({ ok: false, error: 'failed' });
      expect(await b.removeBanner()).toEqual({ ok: false, error: 'failed' });
    });

    check('an update is checked column by column before the handle is found taken', async () => {
      const r = await rig();
      const b = r.backend;
      const theirs = freshHandle();
      await r.signInAs(2);
      data(await b.claimHandle(theirs));
      await r.signInAs(1);
      const mine = freshHandle();
      data(await b.claimHandle(mine));
      expect(await b.updateProfile({ handle: theirs, bio: 'a'.repeat(81) })).toEqual({ ok: false, error: 'invalid' });
      expect(await b.updateProfile({ handle: theirs })).toEqual({ ok: false, error: 'taken' });
      const p = data(await b.ownProfile());
      expect(p?.handle).toBe(mine);
      expect(p?.handleChangedAt).toBeNull();
    });

    check('handle change has a 30 day cooldown', async () => {
      const r = await rig();
      const b = r.backend;
      await r.signInAs(1);
      data(await b.claimHandle(freshHandle()));
      const h2 = freshHandle();
      const p = data(await b.updateProfile({ handle: h2 }));
      expect(p.handle).toBe(h2);
      expect(p.handleChangedAt).not.toBeNull();
      expect(await b.updateProfile({ handle: freshHandle() })).toEqual({ ok: false, error: 'cooldown' });
      expect(data(await b.ownProfile())?.handle).toBe(h2);
    });

    check('docs round trip', async () => {
      const r = await rig();
      const b = r.backend;
      await ready(r, 1);
      const t0 = '2026-01-01T00:00:00.000Z';
      const t1 = '2026-01-02T00:00:00.000Z';
      const t2 = '2026-01-03T00:00:00.000Z';
      const settings = docOf('settings', 'settings', t1, { cm360: 30 });
      const preset = docOf('preset', 'p1', t1, { name: 'one' });
      data(await b.pushDocs([settings, preset]));
      const key = (d: Doc) => `${d.kind}:${d.id}`;
      const byKey = async () => new Map((await pullAll((c) => b.pullDocs(c))).rows.map((d) => [key(d), d]));
      let docs = await byKey();
      expect(docs.size).toBe(2);
      expect(docs.get('settings:settings')).toEqual(settings);
      expect(docs.get('preset:p1')).toEqual(preset);

      data(await b.pushDocs([docOf('settings', 'settings', t0, { cm360: 99 })]));
      data(await b.pushDocs([docOf('preset', 'p1', t1, { name: 'same time' })]));
      data(await b.pushDocs([docOf('preset', 'p1', t2, null, true)]));
      docs = await byKey();
      expect(docs.get('settings:settings')).toEqual(settings);
      expect(docs.get('preset:p1')).toEqual(docOf('preset', 'p1', t2, null, true));

      await ready(r, 2);
      expect((await pullAll((c) => b.pullDocs(c))).rows).toEqual([]);
    });

    check('a doc id holding | and a live doc without data are refused; a tombstone keeps no data', async () => {
      const r = await rig();
      const b = r.backend;
      await ready(r, 1);
      const t = '2026-01-01T00:00:00.000Z';
      expect(await b.pushDocs([docOf('preset', 'a|b', t, { a: 1 })])).toEqual({ ok: false, error: 'invalid' });
      expect(await b.pushDocs([docOf('preset', 'p1', t, null)])).toEqual({ ok: false, error: 'invalid' });
      data(await b.pushDocs([docOf('preset', 'p1', t, { a: 1 }, true)]));
      expect((await pullAll((c) => b.pullDocs(c))).rows).toEqual([docOf('preset', 'p1', t, null, true)]);
    });

    check('deletes only its own docs of the keys given', async () => {
      const r = await rig();
      const b = r.backend;
      const t = '2026-01-01T00:00:00.000Z';
      await ready(r, 2);
      data(await b.pushDocs([docOf('preset', 'p1', t, { name: 'theirs' })]));
      await ready(r, 1);
      data(await b.pushDocs([docOf('preset', 'p1', t, { a: 1 }), docOf('preset', 'p2', t, { a: 2 }), docOf('playlist', 'p1', t, { a: 3 })]));
      data(await b.deleteDocs([{ kind: 'preset', id: 'p1' }, { kind: 'finder', id: 'none' }]));
      const keys = (await pullAll((c) => b.pullDocs(c))).rows.map((d) => `${d.kind}:${d.id}`).sort();
      expect(keys).toEqual(['playlist:p1', 'preset:p2']);

      await ready(r, 2);
      expect((await pullAll((c) => b.pullDocs(c))).rows.map((d) => d.data)).toEqual([{ name: 'theirs' }]);
    });

    check('a player with no profile pushes no runs or docs', async () => {
      const r = await rig();
      const b = r.backend;
      await r.signInAs(1);
      expect((await b.pushRuns([runOf(1)])).ok).toBe(false);
      expect((await b.pushDocs([docOf('preset', 'p1', '2026-01-01T00:00:00.000Z', { a: 1 })])).ok).toBe(false);
      data(await b.claimHandle(freshHandle()));
      expect((await pullAll((c) => b.pullRuns(c))).rows).toEqual([]);
      expect((await pullAll((c) => b.pullDocs(c))).rows).toEqual([]);
      data(await b.pushRuns([runOf(1)]));
    });

    check('quota: a push past the budget lands nothing and answers quota', async () => {
      const r = await rig();
      const b = r.backend;
      await ready(r, 1);
      // A new account holds the day-0 allowance (the live project's accounts are made just now).
      const day0 = clientAllowance(0);
      // Docs: day0.docBytes / DOC_BYTES_MAX docs of the most a doc may be fill the budget.
      const big = (i: number) => docOf('preset', `big${i}`, '2026-01-01T00:00:00.000Z', { s: 'a'.repeat(DOC_BYTES_MAX - 9) });
      for (let i = 0; i < day0.docBytes / DOC_BYTES_MAX; i++) data(await b.pushDocs([big(i)]));
      expect(await b.pushDocs([docOf('preset', 'one_more', '2026-01-01T00:00:00.000Z', { a: 1 })])).toEqual({ ok: false, error: 'quota' });
      expect((await pullAll((c) => b.pullDocs(c))).rows.map((d) => d.id)).not.toContain('one_more');
      // Runs: the day-0 count binds before its bytes, then one more.
      expect(day0.runs * jsonbBytes(runOf(0))).toBeLessThanOrEqual(day0.runBytes);
      for (let i = 0; i < day0.runs; i += 1000) data(await b.pushRuns(Array.from({ length: 1000 }, (_, j) => runOf(i + j))));
      const extra = runOf(day0.runs);
      expect(await b.pushRuns([extra])).toEqual({ ok: false, error: 'quota' });
    }, 300_000);

    check('invalid: rows the client sends past its own filter that the database refuses (a check, a NUL)', async () => {
      const r = await rig();
      const b = r.backend;
      await ready(r, 1);
      // 23514: a length past RUN_MS_MAX; 22P05: U+0000 in a string.
      expect(await b.pushRuns([runOf(1, { durationMs: RUN_MS_MAX + 1 })])).toEqual({ ok: false, error: 'invalid' });
      expect(await b.pushRuns([runOf(2, { mouseName: 'a\u0000b' })])).toEqual({ ok: false, error: 'invalid' });
      expect(await b.pushDocs([docOf('preset', 'p1', '2026-01-01T00:00:00.000Z', { name: 'a\u0000b' })])).toEqual({ ok: false, error: 'invalid' });
      expect((await pullAll((c) => b.pullRuns(c))).rows).toEqual([]);
      expect((await pullAll((c) => b.pullDocs(c))).rows).toEqual([]);
    });

    check('a docs cursor resumed after a new write gives that write alone; a cursor moved back repeats the window', async () => {
      const r = await rig();
      const b = r.backend;
      await ready(r, 1);
      data(await b.pushDocs([docOf('preset', 'p1', '2026-01-01T00:00:00.000Z', { a: 1 })]));
      let cursor: string | null = null;
      for (;;) {
        const page: Page<Doc> = data(await b.pullDocs(cursor));
        if (page.rows.length === 0) break;
        cursor = page.cursor;
      }
      expect(cursor).not.toBeNull();
      await r.elapse(10);
      data(await b.pushDocs([docOf('preset', 'p2', '2026-01-01T00:00:00.000Z', { a: 2 })]));
      expect(data(await b.pullDocs(cursor)).rows.map((d) => d.id)).toEqual(['p2']);
      // overlapCursor (a later pull's 5 minutes back) reads on this backend and brings both again.
      expect(data(await b.pullDocs(overlapCursor(cursor, 300_000))).rows.map((d) => d.id).sort()).toEqual(['p1', 'p2']);
    });

    check('deletes docs whose ids need quoting in the delete\'s list', async () => {
      const r = await rig();
      const b = r.backend;
      await ready(r, 1);
      const ids = ['a,b', 'q"x', 'p(1)', 'back\\slash', 'sp ace', 'keep,me'];
      data(await b.pushDocs(ids.map((id) => docOf('preset', id, '2026-01-01T00:00:00.000Z', { id }))));
      data(await b.deleteDocs(ids.slice(0, 5).map((id) => ({ kind: 'preset' as const, id }))));
      expect((await pullAll((c) => b.pullDocs(c))).rows.map((d) => d.id)).toEqual(['keep,me']);
    });

    check('a tombstone round trip: a tombstone replaces an older live doc, an older live doc does not replace it, a newer one does', async () => {
      const r = await rig();
      const b = r.backend;
      await ready(r, 1);
      const at = (d: number) => new Date(Date.UTC(2026, 0, d)).toISOString();
      const pulled = async () => (await pullAll((c) => b.pullDocs(c))).rows;
      data(await b.pushDocs([docOf('finder', 'f1', at(1), { v: 1 })]));
      data(await b.pushDocs([docOf('finder', 'f1', at(3), null, true)]));
      expect(await pulled()).toEqual([docOf('finder', 'f1', at(3), null, true)]);
      data(await b.pushDocs([docOf('finder', 'f1', at(2), { v: 2 })]));
      expect(await pulled()).toEqual([docOf('finder', 'f1', at(3), null, true)]);
      data(await b.pushDocs([docOf('finder', 'f1', at(4), { v: 4 })]));
      expect(await pulled()).toEqual([docOf('finder', 'f1', at(4), { v: 4 })]);
    });

    check('runs are insert only', async () => {
      const r = await rig();
      const b = r.backend;
      await ready(r, 1);
      const run = runOf(1);
      data(await b.pushRuns([run]));
      data(await b.pushRuns([{ ...run, score: 9999 }]));
      const { rows } = await pullAll((c) => b.pullRuns(c));
      expect(rows).toEqual([{ summary: run, verified: false, held: false, logPath: null }]);

      await ready(r, 2);
      expect((await pullAll((c) => b.pullRuns(c))).rows).toEqual([]);
    });

    check('pull pages past 1000', async () => {
      const r = await rig();
      const b = r.backend;
      await ready(r, 1);
      const runs = Array.from({ length: 1001 }, (_, i) => runOf(i));
      for (let i = 0; i < runs.length; i += 250) data(await b.pushRuns(runs.slice(i, i + 250)));
      const { rows, pages } = await pullAll((c) => b.pullRuns(c));
      expect(pages).toBeGreaterThanOrEqual(2);
      expect(rows.length).toBe(1001);
      expect(new Set(rows.map((x) => x.summary.id))).toEqual(new Set(runs.map((x) => x.id)));
    }, 60_000);

    check('export holds everything and no email', async () => {
      const r = await rig();
      const b = r.backend;
      await r.signInAs(1);
      const h = freshHandle();
      data(await b.claimHandle(h));
      const run = runOf(1);
      data(await b.pushRuns([run]));
      const doc = docOf('preset', 'p1', '2026-01-02T00:00:00.000Z', { name: 'one' });
      data(await b.pushDocs([doc]));
      const ex = data(await b.exportAll());
      expect(ex.profile?.handle).toBe(h);
      expect(ex.runs).toEqual([{ summary: run, verified: false, held: false, logPath: null }]);
      expect(ex.docs).toEqual([doc]);
      expect(Array.isArray(ex.submissions)).toBe(true);
      expect(JSON.stringify(ex)).not.toContain('email');
    });

    check('a profile reads by handle in any case, signed out, and counts unverified runs', async () => {
      const r = await rig();
      const b = r.backend;
      await r.signInAs(1);
      const id = (await b.session())!.id;
      const h = freshHandle();
      data(await b.claimHandle(h));
      const setup = { mouse: 'viper', dpi: 1600, cm360: 34, gameId: null };
      const finder = { state: 'found' as const, cm360: 34 };
      data(await b.updateProfile({ bio: 'hi', setup, finder, showSetup: false }));
      data(await b.pushRuns([runOf(1), runOf(2, { drill: 'flicks', durationMs: 60000 }), runOf(3, { drill: 'clusters', durationMs: 120000, endedAtMs: 90000 })]));
      await r.signOut();

      const page = data(await b.profile(h.toUpperCase()));
      expect(page?.profile).toMatchObject({ id, handle: h, bio: 'hi', setup: null, finder });
      expect(page).toMatchObject({ runs: 3, playedMs: 30000 + 60000 + 90000, drills: 3 });
      expect(data(await b.profile(freshHandle()))).toBeNull();
    });

    check('unverified runs stay off every public read but the activity', async () => {
      const r = await rig();
      const b = r.backend;
      await r.signInAs(1);
      const id = (await b.session())!.id;
      data(await b.claimHandle(freshHandle()));
      const run = runOf(1);
      data(await b.pushRuns([run, runOf(2)]));
      expect(data(await b.recent(id))).toEqual([]);
      await r.signOut();

      expect(data(await b.bests(id))).toEqual([]);
      expect(data(await b.recent(id))).toEqual([]);
      expect(data(await b.series(id, GRID30))).toEqual([]);
      expect(data(await b.run(id, run.id))).toBeNull();
      expect(data(await b.boardRank(GRID30, null, id))).toBeNull();
      // The runs are at 2026-01-01T00:00:01Z: the evening of 31 Dec in Eastern.
      expect(data(await b.activity(id, '2025-12-31'))).toEqual([{ day: '2025-12-31', runs: 2 }]);
      expect(data(await b.activity(id, '2026-01-01'))).toEqual([]);
    });

    check('seasons: finished months only, ranks 1 to 3, boards only', async () => {
      const r = await rig();
      const rows = data(await r.backend.seasons());
      const thisMonth = easternDay(Date.now()).slice(0, 7);
      for (const row of rows) {
        expect(row.month >= FIRST_SEASON).toBe(true);
        expect(row.month < thisMonth).toBe(true);
        expect([1, 2, 3]).toContain(row.rank);
        expect(isBoard(row.board)).toBe(true);
        expect(typeof row.handle).toBe('string');
      }
    });

    check('a renamed handle moves the profile', async () => {
      const r = await rig();
      const b = r.backend;
      await r.signInAs(1);
      const old = freshHandle();
      const p = data(await b.claimHandle(old));
      const next = freshHandle();
      data(await b.updateProfile({ handle: next }));
      expect(data(await b.profile(old))).toBeNull();
      expect(data(await b.profile(next))?.profile.id).toBe(p.id);
    });

    check('boards read signed out, ranked from 1', async () => {
      const r = await rig();
      const b = r.backend;
      for (const since of PERIODS.map((p) => periodStart(p, new Date()))) {
        const { rows, total } = data(await b.board(GRID30, since, 1));
        expect(rows.length).toBeLessThanOrEqual(PAGE_SIZE);
        expect(total).toBeGreaterThanOrEqual(rows.length);
        expect(rows.map((x) => x.rank)).toEqual(rows.map((_, i) => i + 1));
      }
      expect(data(await b.log(`${crypto.randomUUID()}/${crypto.randomUUID()}.avl.gz`))).toBeNull();
    });

    check('a verified run appears on its board and opens', async (ctx) => {
      const r = await rig();
      const b = r.backend;
      await r.signInAs(1);
      const me = (await b.session())!.id;
      data(await b.claimHandle(freshHandle()));
      const [ticket] = data(await b.tickets(GRID15, 1));
      // A shared board of 20 players or more holds a run far past its top (HOLD_OVER_TOP, holdsOverTop): the
      // run is one that top does not hold, whatever the board's size when it is judged.
      const top = data(await b.board(GRID15, null, 1)).rows[0]?.score ?? null;
      const run = humanRunUnder(runCfg(GRID15.drill, GRID15.durationMs, ticket.seed), top, 12);
      if (run === null) return ctx.skip(`every honest run scores past ${HOLD_OVER_TOP} × the board's top of ${top}`);
      const summary = summaryFor(run);
      const logGz = await gzip(encodeLog(run.log)!);
      // A ticket's run cannot be submitted before it could have been played.
      await r.elapse(GRID15.durationMs);
      const res = data(await b.submit(summary, ticket, logGz));
      expect(res).toMatchObject({ status: 'verified', reason: null, logStored: true, newBest: true });

      await r.signOut();
      const mine = data(await b.boardRank(GRID15, null, me));
      expect(mine?.row).toMatchObject({ userId: me, runId: summary.id, score: run.result.score, hasLog: true });
      expect(mine?.row.rank).toBe(res.rank);
      expect(data(await b.board(GRID15, null, Math.ceil(mine!.row.rank / PAGE_SIZE))).rows).toContainEqual(mine!.row);
      const pub = data(await b.run(me, summary.id));
      expect(pub).toMatchObject({ userId: me, summary: { id: summary.id, score: run.result.score } });
      const gz = data(await b.log(pub!.logPath!));
      expect(gz).not.toBeNull();
      expect(replay(decodeLog(await gunzipCapped(gz!, MAX_LOG_BYTES))).score).toBe(mine!.row.score);
    }, 60_000);

    check('a verified switching run keeps switchRules when read back', async (ctx) => {
      const r = await rig();
      const b = r.backend;
      await r.signInAs(1);
      const me = (await b.session())!.id;
      data(await b.claimHandle(freshHandle()));
      const board: Board = { drill: 'switchflick', durationMs: 15000 };
      const [ticket] = data(await b.tickets(board, 1));
      const top = data(await b.board(board, null, 1)).rows[0]?.score ?? null;
      const run = scriptedSwitchFlickRun(ticket.seed, board.durationMs);
      if (!underTop(run.result.score, top)) return ctx.skip(`the scripted run scores past ${HOLD_OVER_TOP} × the board's top of ${top}`);
      const summary = summaryFor(run);
      expect(summary.switchRules).toBeDefined();
      await r.elapse(board.durationMs);
      expect(data(await b.submit(summary, ticket, await gzip(encodeLog(run.log)!)))).toMatchObject({ status: 'verified', reason: null });
      const pub = data(await b.run(me, summary.id));
      expect(pub?.summary.switchRules).toBe(summary.switchRules);
    }, 60_000);

    /**
     * Player `n` (with a handle) plays today's daily `runs` times, each honest run (humanRun of seeds
     * 1, 2, …) on its own daily ticket, kept under the daily board's top (a run far past it is held);
     * null when there is no daily today or every honest run is held. Answers the day and the scores.
     */
    const playDaily = async (r: ContractRig, runs: number): Promise<{ today: DailyToday; scores: number[] } | null> => {
      const b = r.backend;
      const today = data(await b.daily());
      if (today === null) return null;
      const tickets = data(await b.dailyTickets(runs));
      expect(tickets).toHaveLength(runs);
      const top = data(await b.dailyBoard(today.number, 1)).rows[0]?.score ?? null;
      const cfg = dailyConfig(today, runCfg(today.drill, today.durationMs, today.seed).degPerCount);
      const scores: number[] = [];
      // A ticket's run cannot be submitted before it could have been played.
      await r.elapse(today.durationMs);
      for (let i = 0; i < runs; i++) {
        const run = humanRun(cfg, i + 1);
        if (!underTop(run.result.score, top)) return null;
        expect(tickets[i]).toMatchObject({ daily: today.number, seed: today.seed, drill: today.drill, durationMs: today.durationMs });
        const summary = summaryFor(run, { daily: today.number, twist: today.twist });
        const res = data(await b.submit(summary, tickets[i], await gzip(encodeLog(run.log)!)));
        expect(res).toMatchObject({ status: 'verified', reason: null, logStored: false });
        scores.push(run.result.score);
        // One submission per 2 seconds.
        await r.elapse(2_100);
      }
      return { today, scores };
    };

    check('daily answers today\'s def, or null before day 1', async (ctx) => {
      const r = await rig();
      const b = r.backend;
      // Public: no session needed. A fresh rig's clock is the real one; the dates either side of the
      // call allow for crossing eastern midnight during it.
      const before = easternDate(Date.now());
      const today = data(await b.daily());
      const after = easternDate(Date.now());
      if (today === null) return ctx.skip('no daily yet (before day 1)');
      expect([before, after]).toContain(today.date);
      const epoch = epochOf(today);
      expect(epoch).not.toBeNull();
      expect(dailyFor(today.date, epoch!)).toEqual({ number: today.number, date: today.date, drill: today.drill, durationMs: today.durationMs, twist: today.twist });
      expect(Number.isInteger(today.seed) && today.seed >= 0 && today.seed < 2 ** 32).toBe(true);
      // The same day's daily, asked again, is the same (unless the day has turned since).
      const again = data(await b.daily());
      if (again?.date === today.date) expect(again).toEqual(today);
      else expect(again?.date).toBe(easternDate(Date.now()));
    });

    check('dailyTickets need a handle', async () => {
      const r = await rig();
      const b = r.backend;
      expect(await b.dailyTickets(1)).toEqual({ ok: false, error: 'failed' });
      await r.signInAs(1);
      expect(await b.dailyTickets(1)).toEqual({ ok: false, error: 'failed' });
    });

    check('dailyBoard rows are best-per-player, ranked from 1', async (ctx) => {
      const r = await rig();
      const b = r.backend;
      await ready(r, 1);
      const me = (await b.session())!.id;
      const played = await playDaily(r, 2);
      if (played === null) return ctx.skip('no daily today, or every honest run is held by the board\'s top');
      await r.signOut();
      const { rows, total } = data(await b.dailyBoard(played.today.number, 1));
      expect(rows.map((x) => x.rank)).toEqual(rows.map((_, i) => i + 1));
      expect(total).toBeGreaterThanOrEqual(rows.length);
      expect(new Set(rows.map((x) => x.userId)).size).toBe(rows.length);
      const mine = data(await b.dailyMe(played.today.number, me)).own;
      expect(mine?.row).toMatchObject({ userId: me, score: Math.max(...played.scores), hasLog: false });
      expect(mine?.total).toBe(total);
      expect(data(await b.dailyBoard(played.today.number, Math.ceil(mine!.row.rank / PAGE_SIZE))).rows).toContainEqual(mine!.row);
      // No drill board shows a daily run.
      const board = { drill: played.today.drill, durationMs: played.today.durationMs };
      expect(data(await b.boardRank(board, null, me))).toBeNull();
    }, 180_000);

    check('dailyMe gives the own row, or null, and a streak', async (ctx) => {
      const r = await rig();
      const b = r.backend;
      await ready(r, 2);
      const other = (await b.session())!.id;
      await ready(r, 1);
      const me = (await b.session())!.id;
      const played = await playDaily(r, 1);
      if (played === null) return ctx.skip('no daily today, or every honest run is held by the board\'s top');
      const day = played.today.number;
      const mine = data(await b.dailyMe(day, me));
      expect(mine.own?.row).toMatchObject({ userId: me, score: played.scores[0] });
      expect(mine.streak).toEqual({ best: 1, lastDay: day, lastRun: 1 });
      expect(data(await b.dailyMe(day + 1, me))).toEqual({ own: null, streak: { best: 1, lastDay: day, lastRun: 1 } });
      expect(data(await b.dailyMe(day, other))).toEqual({ own: null, streak: { best: 0, lastDay: null, lastRun: 0 } });
      // the streak is the caller's alone: another player, or anyone signed out, sees the row but no streak
      const none = { best: 0, lastDay: null, lastRun: 0 };
      await r.signInAs(2);
      expect(data(await b.dailyMe(day, me))).toEqual({ own: mine.own, streak: none });
      await r.signOut();
      expect(data(await b.dailyMe(day, me))).toEqual({ own: mine.own, streak: none });
    }, 120_000);

    check('dailyDays gives the signed-in player their own days played with their ranks, and nothing of another', async (ctx) => {
      const r = await rig();
      const b = r.backend;
      await ready(r, 2);
      const other = (await b.session())!.id;
      await ready(r, 1);
      const me = (await b.session())!.id;
      const played = await playDaily(r, 1);
      if (played === null) return ctx.skip('no daily today, or every honest run is held by the board\'s top');
      const day = played.today.number;
      const rank = data(await b.dailyMe(day, me)).own!;
      expect(data(await b.dailyDays(Math.max(1, day - 41), day, me))).toEqual([{ day, rank: rank.row.rank, total: rank.total }]);
      expect(data(await b.dailyDays(day + 1, day + 41, me))).toEqual([]);
      expect(data(await b.dailyDays(Math.max(1, day - 41), day, other))).toEqual([]);
      expect(await b.dailyDays(0, day, me)).toEqual({ ok: false, error: 'failed' });
      // signed in as another player, or signed out: none of mine
      await r.signInAs(2);
      expect(data(await b.dailyDays(Math.max(1, day - 41), day, me))).toEqual([]);
      await r.signOut();
      const out = await b.dailyDays(Math.max(1, day - 41), day, me);
      expect(out.ok ? out.data : []).toEqual([]);
    }, 120_000);

    check('delete removes the account', async () => {
      const r = await rig();
      const b = r.backend;
      await r.signInAs(2);
      const other = freshHandle();
      data(await b.claimHandle(other));
      await r.signInAs(1);
      data(await b.claimHandle(freshHandle()));
      data(await b.pushRuns([runOf(1)]));
      data(await b.pushDocs([docOf('preset', 'p1', '2026-01-02T00:00:00.000Z', { name: 'one' })]));

      data(await b.deleteAccount());
      expect(await b.session()).toBeNull();

      await r.signInAs(1);
      expect(data(await b.ownProfile())).toBeNull();
      expect((await pullAll((c) => b.pullRuns(c))).rows).toEqual([]);
      expect((await pullAll((c) => b.pullDocs(c))).rows).toEqual([]);

      await r.signInAs(2);
      expect(data(await b.ownProfile())?.handle).toBe(other);
    });

    // Rooms. Player 1 makes the room; player 2 is the second player where a case needs one.

    /** Signs in as player `n` with a handle and the room `code` as they read it (a member's). */
    const roomIn = async (r: ContractRig, n: 1 | 2, code: string): Promise<RoomState> => {
      await r.signInAs(n);
      const read = data(await r.backend.roomState(code));
      if (read.kind !== 'in') throw new Error(`expected in, got ${read.kind}`);
      return read.state;
    };
    /** Player 1 makes a room of ROOM_GRID, then (with `second`) player 2 joins it; signed in as player 1 after. */
    const makeRoom = async (r: ContractRig, second: boolean, settings: RoomSettingsInput = ROOM_GRID): Promise<{ code: string; host: string; other: string | null }> => {
      await ready(r, 2);
      const other = (await r.backend.session())!.id;
      await ready(r, 1);
      const host = (await r.backend.session())!.id;
      const { code } = data(await r.backend.roomCreate(settings));
      if (!second) return { code, host, other: null };
      await r.signInAs(2);
      data(await r.backend.roomJoin(code));
      await r.signInAs(1);
      return { code, host, other };
    };

    check('roomCreate then roomState: the maker is host, the only member, in the lobby', async () => {
      const r = await rig();
      const b = r.backend;
      const { code, host } = await makeRoom(r, false);
      expect(code).toMatch(/^[A-Z2-9]{4}$/);
      const state = await roomIn(r, 1, code);
      expect(state).toMatchObject({ code, host, public: false, locked: false, match: 1, phase: 'lobby', round: null, results: [] });
      expect(state.members.map((m) => m.userId)).toEqual([host]);
      expect(state.settings).toMatchObject({ drill: { kind: 'builtin', drill: 'gridshot', durationMs: 30000 }, twist: null, match: 'one' });
      // One open room a player: a second create names the first.
      expect(await b.roomCreate(ROOM_GRID)).toEqual({ ok: false, error: 'have_room', code });
      expect(await b.roomCreate({ ...ROOM_GRID, drill: 'nope' } as unknown as RoomSettingsInput)).toEqual({ ok: false, error: 'failed' });
    });

    check('roomJoin by a second player; roomState lists both', async () => {
      const r = await rig();
      const b = r.backend;
      const { code, host } = await makeRoom(r, false);
      await r.signInAs(2);
      const me = (await b.session())!.id;
      const { id } = data(await b.roomJoin(code.toLowerCase()));
      const state = await roomIn(r, 2, code);
      expect(state.id).toBe(id);
      expect(state.members.map((m) => m.userId)).toEqual([host, me]);
      expect(state.host).toBe(host);
      expect(await b.roomJoin('0000')).toEqual({ ok: false, error: 'not_found' });
    });

    check('roomAct ready, watch, public and lock; host-only actions refused for the other', async () => {
      const r = await rig();
      const b = r.backend;
      const { code, host, other } = await makeRoom(r, true);
      await r.signInAs(2);
      data(await b.roomAct(code, { kind: 'ready', on: true }));
      expect((await roomIn(r, 2, code)).members.find((m) => m.userId === other)!.readyAt).not.toBeNull();
      data(await b.roomAct(code, { kind: 'watch', on: true }));
      expect((await roomIn(r, 2, code)).members.find((m) => m.userId === other)).toMatchObject({ watching: true, readyAt: null });
      data(await b.roomAct(code, { kind: 'seen' }));
      for (const a of [{ kind: 'public', on: true }, { kind: 'lock', on: true }, { kind: 'kick', userId: host }, { kind: 'new_match' }] as const) {
        expect(await b.roomAct(code, a)).toEqual({ ok: false, error: 'not_host' });
      }
      expect(await b.roomSettings(code, { ...ROOM_GRID, match: 'ft3' })).toEqual({ ok: false, error: 'not_host' });
      expect(await b.roomStart(code, false)).toEqual({ ok: false, error: 'not_host' });

      await r.signInAs(1);
      data(await b.roomAct(code, { kind: 'public', on: true }));
      data(await b.roomAct(code, { kind: 'lock', on: true }));
      data(await b.roomSettings(code, { ...ROOM_GRID, match: 'ft3' }));
      const state = await roomIn(r, 1, code);
      expect(state).toMatchObject({ public: true, locked: true });
      expect(state.settings.match).toBe('ft3');
    });

    check('roomPeek answers public facts signed in (`failed` signed out); roomsPublic lists a public room', async () => {
      const r = await rig();
      const b = r.backend;
      const { code } = await makeRoom(r, false);
      data(await b.roomAct(code, { kind: 'public', on: true }));
      const peek = { code, players: 1, phase: 'lobby', public: true, locked: false };

      await r.signOut();
      expect(await b.roomPeek(code)).toEqual({ ok: false, error: 'failed' });
      expect(data(await b.roomsPublic()).find((p) => p.code === code)).toMatchObject(peek);

      await r.signInAs(2);
      const seen = data(await b.roomPeek(code.toLowerCase()));
      expect(seen).toMatchObject(peek);
      expect(seen!.settings).toMatchObject({ drill: { kind: 'builtin', drill: 'gridshot', durationMs: 30000 }, twist: null, match: 'one' });
      expect(data(await b.roomPeek('0000'))).toBeNull();
      // A stranger's roomState is the same peek, from outside.
      expect(data(await b.roomState(code))).toMatchObject({ kind: 'outside', kicked: false, peek });
    });

    check('roomStart then roomState: the round has the roster\'s seed', async () => {
      const r = await rig();
      const b = r.backend;
      const { code, host, other } = await makeRoom(r, true);
      expect(await b.roomStart(code, false)).toEqual({ ok: false, error: 'not_ready' });
      data(await b.roomAct(code, { kind: 'ready', on: true }));
      await r.signInAs(2);
      data(await b.roomAct(code, { kind: 'ready', on: true }));
      await r.signInAs(1);
      const started = data(await b.roomStart(code, false));
      expect(started.round).toBe(1);
      const mine = await roomIn(r, 1, code);
      expect(mine.phase).toBe('round');
      expect(mine.round).toMatchObject({ round: 1, match: 1, closed: false, goAt: started.goAt });
      expect([...mine.round!.roster].sort()).toEqual([host, other].sort());
      expect(Number.isInteger(mine.round!.seed)).toBe(true);
      expect(mine.members.every((m) => m.readyAt === null)).toBe(true);
      expect((await roomIn(r, 2, code)).round!.seed).toBe(mine.round!.seed);
      await r.signInAs(1);
      expect(await b.roomStart(code, false)).toEqual({ ok: false, error: 'busy' });
      expect(await b.roomSettings(code, ROOM_GRID)).toEqual({ ok: false, error: 'busy' });
    });

    check('roomSubmit forfeit gives dnf', async () => {
      const r = await rig();
      const b = r.backend;
      const { code, other } = await makeRoom(r, true);
      data(await b.roomAct(code, { kind: 'ready', on: true }));
      await r.signInAs(2);
      data(await b.roomAct(code, { kind: 'ready', on: true }));
      await r.signInAs(1);
      const { round } = data(await b.roomStart(code, false));

      await r.signInAs(2);
      expect(data(await b.roomSubmit(code, round, 'forfeit'))).toEqual({ status: 'dnf' });
      // A retry answers the stored result.
      expect(data(await b.roomSubmit(code, round, 'forfeit'))).toEqual({ status: 'dnf' });
      expect(await b.roomSubmit(code, round + 1, 'forfeit')).toEqual({ ok: false, error: 'closed' });
      await r.signInAs(1);
      expect(data(await b.roomSubmit(code, round, 'forfeit'))).toEqual({ status: 'dnf' });

      const state = await roomIn(r, 1, code);
      expect(state.phase).toBe('over');
      expect(state.round!.closed).toBe(true);
      expect(state.results.map((x) => x.status)).toEqual(['dnf', 'dnf']);
      expect(state.results.some((x) => x.userId === other)).toBe(true);
      expect(await b.roomSubmit('0000', round, 'forfeit')).toEqual({ ok: false, error: 'no_round' });
    });

    /** An arcade room of both players with its round started and `RUN_MS` of it run; signed in as player 1. Gives the room's id, the round and both players. */
    const arcadeRound = async (r: ContractRig) => {
      const b = r.backend;
      const { code, host, other } = await makeRoom(r, true, ROOM_ARCADE);
      data(await b.roomAct(code, { kind: 'ready', on: true }));
      await r.signInAs(2);
      data(await b.roomAct(code, { kind: 'ready', on: true }));
      await r.signInAs(1);
      const { round } = data(await b.roomStart(code, false));
      const { id } = (await roomIn(r, 1, code));
      await r.elapse(ROUND_LEAD_MS + 1000);
      return { code, id, round, host, other: other! };
    };

    check('roomAttack then roomArcade as the target sees the row', async () => {
      const r = await rig();
      const b = r.backend;
      const { id, round, host, other } = await arcadeRound(r);
      expect(await b.roomAttack(id, round, { to: host, seq: 1, kind: 'fog', level: 3, sentMs: 1000 })).toEqual({ ok: false, error: 'bad_target' });
      expect(await b.roomAttack(id, round, { to: other, seq: 1, kind: 'fog', level: 3, sentMs: 1000 })).toEqual({ ok: true, data: null });
      expect(await b.roomAttack(id, round, { to: other, seq: 1, kind: 'fog', level: 3, sentMs: 1000 })).toEqual({ ok: false, error: 'bad_seq' });
      expect(await b.roomAttack(id, round + 1, { to: other, seq: 2, kind: 'fog', level: 3, sentMs: 1000 })).toEqual({ ok: false, error: 'not_found' });
      // the sender's own rows are no one's but the target's
      expect(data(await b.roomArcade(id, round))).toEqual({ attacks: [], out: [] });
      await r.signInAs(2);
      const got = data(await b.roomArcade(id, round));
      expect(got.out).toEqual([]);
      expect(got.attacks).toEqual([{ from: host, seq: 1, kind: 'fog', level: 3, sentMs: 1000, atMs: expect.any(Number) }]);
      expect(await b.roomArcade(id, round + 1)).toEqual({ ok: false, error: 'not_found' });
      await r.signOut();
      expect(await b.roomAttack(id, round, { to: other, seq: 2, kind: 'fog', level: 3, sentMs: 1000 })).toEqual({ ok: false, error: 'failed' });
      expect(await b.roomArcade(id, round)).toEqual({ ok: false, error: 'failed' });
    });

    check('roomArcade.out lists a submitted player', async () => {
      const r = await rig();
      const b = r.backend;
      const { code, id, round, host, other } = await arcadeRound(r);
      expect(data(await b.roomArcade(id, round)).out).toEqual([]);
      await r.signInAs(2);
      expect(data(await b.roomSubmit(code, round, 'forfeit'))).toEqual({ status: 'dnf' });
      expect(data(await b.roomArcade(id, round)).out).toEqual([other]);
      await r.signInAs(1);
      expect(data(await b.roomArcade(id, round)).out).toEqual([other]);
      // a player who is out takes no attack
      expect(await b.roomAttack(id, round, { to: other, seq: 1, kind: 'tiny', level: 1, sentMs: 1000 })).toEqual({ ok: false, error: 'bad_target' });
      expect(host).not.toBe(other);
    });

    check('a bus subscriber hears attack with to/from/seq', async () => {
      const r = await rig();
      const b = r.backend;
      const { id, round, host, other } = await arcadeRound(r);
      await r.signInAs(2);
      const heard: unknown[] = [];
      const up: boolean[] = [];
      const bus = b.roomBus();
      bus.subscribe(id, other, { nudge: () => {}, live: () => {}, react: () => {}, attack: (p) => void heard.push(p), presence: () => {}, status: (s) => void up.push(s) });
      try {
        await vi.waitFor(() => expect(up).toContain(true), { timeout: 10_000 });
        await r.signInAs(1);
        data(await b.roomAttack(id, round, { to: other, seq: 1, kind: 'rush', level: 2, sentMs: 1000 }));
        await vi.waitFor(() => expect(heard).toEqual([{ to: other, from: host, seq: 1 }]), { timeout: 10_000 });
      } finally {
        bus.close();
      }
    }, 30_000);

    check('signed out: roomState is `failed`', async () => {
      const r = await rig();
      const b = r.backend;
      const { code } = await makeRoom(r, false);
      await r.signOut();
      expect(await b.roomState(code)).toEqual({ ok: false, error: 'failed' });
      expect(await b.roomAct(code, { kind: 'seen' })).toEqual({ ok: false, error: 'failed' });
      expect(await b.roomJoin(code)).toEqual({ ok: false, error: 'failed' });
      expect(await b.roomCreate(ROOM_GRID)).toEqual({ ok: false, error: 'failed' });
      expect(await b.roomSubmit(code, 1, 'forfeit')).toEqual({ ok: false, error: 'failed' });
    });

    const unknown = Object.keys(skip).filter((t) => !titles.has(t));
    if (unknown.length > 0) throw new Error(`backendContract: no case is titled ${unknown.join(', ')}`);
  });
}
