import { describe, expect, it } from 'vitest';
import { DRILL_IDS } from '../sim';
import { BANNERS, CUSTOM_BANNER, bannerAllowed, bannerLabel, isBannerId, shownBanner, type Placement } from './banners';
import { BOARDS, type Board } from './boards';

const board = (drill: Board['drill'], durationMs: number): Board => BOARDS.find((b) => b.drill === drill && b.durationMs === durationMs)!;
const at = (rank: number, b = board('gridshot', 30000)): Placement => ({ board: b, rank });

describe('BANNERS', () => {
  it('has at least 8 built-ins, then podium, top 10 and a #1 per drill, ids unique', () => {
    const builtins = BANNERS.filter((b) => b.kind === 'builtin');
    expect(builtins.length).toBeGreaterThanOrEqual(8);
    expect(BANNERS.slice(0, builtins.length)).toEqual(builtins);
    const unlocks = BANNERS.filter((b) => b.kind === 'unlock').map((b) => ('unlock' in b ? b.unlock : null));
    expect(unlocks).toEqual([{ kind: 'podium' }, { kind: 'top10' }, ...DRILL_IDS.map((drill) => ({ kind: 'first', drill }))]);
    expect(new Set(BANNERS.map((b) => b.id)).size).toBe(BANNERS.length);
    expect(BANNERS.some((b) => (b.id as string) === CUSTOM_BANNER)).toBe(false);
  });

  it('ids are what the database checks: lowercase, digits and dashes', () => {
    for (const b of BANNERS) expect(b.id).toMatch(/^[a-z0-9-]+$/);
  });
});

describe('isBannerId', () => {
  it('takes the list and custom, nothing else', () => {
    for (const b of BANNERS) expect(isBannerId(b.id)).toBe(true);
    expect(isBannerId(CUSTOM_BANNER)).toBe(true);
    for (const v of [null, undefined, '', 'Grid', 'first-', 'first-nope', 'toString', 'constructor', 7, {}]) expect(isBannerId(v)).toBe(false);
  });
});

describe('bannerAllowed', () => {
  it('built-ins always', () => {
    expect(bannerAllowed('grid', [])).toBe(true);
  });

  it('podium: an all-time rank of 3 or better on any board', () => {
    expect(bannerAllowed('podium', [at(3)])).toBe(true);
    expect(bannerAllowed('podium', [at(4)])).toBe(false);
    expect(bannerAllowed('podium', [at(40), at(1, board('clusters', 120000))])).toBe(true);
    expect(bannerAllowed('podium', [])).toBe(false);
  });

  it('top 10: 10 or better', () => {
    expect(bannerAllowed('top10', [at(10)])).toBe(true);
    expect(bannerAllowed('top10', [at(11)])).toBe(false);
  });

  it('#1 of a drill: first on any board of that drill, and only that drill', () => {
    expect(bannerAllowed('first-gridshot', [at(1, board('gridshot', 60000))])).toBe(true);
    expect(bannerAllowed('first-gridshot', [at(2)])).toBe(false);
    expect(bannerAllowed('first-flicks', [at(1)])).toBe(false);
    expect(bannerAllowed('first-flicks', [at(1), at(1, board('flicks', 15000))])).toBe(true);
  });

  it('custom: never by placements (the profile read decides it by the upload)', () => {
    expect(bannerAllowed(CUSTOM_BANNER, [at(1)])).toBe(false);
  });
});

describe('shownBanner', () => {
  it('the stored banner while allowed, else none', () => {
    expect(shownBanner(null, [at(1)])).toBeNull();
    expect(shownBanner('dusk', [])).toBe('dusk');
    expect(shownBanner('podium', [at(3)])).toBe('podium');
    // A podium banner on a player who drops to #4 shows the default.
    expect(shownBanner('podium', [at(4)])).toBeNull();
    expect(shownBanner('custom', [at(1)])).toBeNull();
    expect(shownBanner('nope', [at(1)])).toBeNull();
  });
});

describe('bannerLabel', () => {
  it('lowercase labels', () => {
    expect(BANNERS.map((b) => bannerLabel(b.id))).toEqual([
      'grid',
      'flick',
      'scope',
      'trace',
      'swarm',
      'dusk',
      'contour',
      'pulse',
      'mosaic',
      'aurora',
      'podium',
      'top 10',
      '#1 gridshot',
      '#1 flicks',
      '#1 precision',
      '#1 tracking',
      '#1 clusters',
    ]);
    expect(bannerLabel(CUSTOM_BANNER)).toBe('custom');
  });
});
