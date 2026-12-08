import { describe, expect, it } from 'vitest';
import { FINDER_RULES } from '../finder/block';
import type { FinderEstimate } from '../finder/estimate';
import { BLOCKS_PER_SESSION } from '../finder/plan';
import type { FinderBlockRecord } from '../finder/record';
import { DEFAULT_SETTINGS, type FinderSession, type Settings } from '../store';
import { theme } from '../theme';
import { AVATAR_URL_MAX, avatarOk, avatarTint, cleanBio, finderCardOf, setupCardOf } from './profile';

describe('cleanBio', () => {
  it('allows 80 code points and refuses 81', () => {
    expect(cleanBio('a'.repeat(80))).toBe('a'.repeat(80));
    expect(cleanBio('a'.repeat(81))).toBeNull();
  });

  it('turns control characters and newlines into one space, trimmed', () => {
    expect(cleanBio('a\nb\u0000c')).toBe('a b c');
    expect(cleanBio('  a\r\n\tb  ')).toBe('a b');
    expect(cleanBio('a b')).toBe('a b');
    expect(cleanBio('')).toBe('');
  });

  it('removes format characters: bidi overrides and zero-width characters', () => {
    expect(cleanBio('a‮evil‬b')).toBe('aevilb');
    expect(cleanBio('a​b‍c﻿d⁦e⁩')).toBe('abcde');
    expect(cleanBio('​ a ​')).toBe('a');
    expect(cleanBio(`${'a'.repeat(80)}​`)).toBe('a'.repeat(80));
  });

  it('counts astral emoji as one each', () => {
    const forty = '😀'.repeat(40);
    expect(forty.length).toBe(80);
    expect(cleanBio(forty)).toBe(forty);
    expect(cleanBio('😀'.repeat(80))).toBe('😀'.repeat(80));
    expect(cleanBio('😀'.repeat(81))).toBeNull();
  });
});

describe('avatarOk', () => {
  it.each([
    [null, true],
    ['https://cdn.discordapp.com/avatars/1/a.png', true],
    ['https://lh3.googleusercontent.com/a/x=s96-c', true],
    ['https://pbs.twimg.com/profile_images/1/a_400x400.jpg', true],
    ['https://avatars.githubusercontent.com/u/1?v=4', false],
    ['https://cdn.discordapp.com.evil.com/a.png', false],
    ['http://cdn.discordapp.com/a.png', false],
    ['https://evil.com/x', false],
    ['https://evil.cdn.discordapp.com/a.png', false],
    ['https://u@cdn.discordapp.com/a.png', false],
    ['https://cdn.discordapp.com:8443/a.png', false],
    ['not a url', false],
    ['', false],
  ])('%j → %s', (url, ok) => {
    expect(avatarOk(url)).toBe(ok);
  });

  it('a storage avatar passes only with its origin', () => {
    const origin = 'https://abcdefghijklmnopqrst.supabase.co';
    const url = `${origin}/storage/v1/object/public/avatars/11111111-1111-4111-8111-111111111111/avatar.webp?v=1`;
    expect(avatarOk(url)).toBe(false);
    expect(avatarOk(url, null)).toBe(false);
    expect(avatarOk(url, origin)).toBe(true);
    expect(avatarOk(url, 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co')).toBe(false);
    expect(avatarOk('https://cdn.discordapp.com/a.png', origin)).toBe(true);
    expect(avatarOk(null, origin)).toBe(true);
  });

  it(`allows ${AVATAR_URL_MAX} code points and refuses one more`, () => {
    const base = 'https://cdn.discordapp.com/';
    expect(avatarOk(base + '🎯'.repeat(AVATAR_URL_MAX - base.length))).toBe(true);
    expect(avatarOk(base + '🎯'.repeat(AVATAR_URL_MAX - base.length + 1))).toBe(false);
  });
});

describe('setupCardOf', () => {
  it('reads the active mouse', () => {
    expect(setupCardOf(DEFAULT_SETTINGS)).toEqual({ mouse: 'mouse', dpi: 800, cm360: 34, gameId: null });
    const s: Settings = {
      ...DEFAULT_SETTINGS,
      gameId: 'valorant',
      cm360: 41.5,
      mice: [{ id: 'a', name: 'a', dpi: 400 }, { id: 'b', name: 'x'.repeat(40), dpi: 1600 }],
      activeMouseId: 'b',
    };
    expect(setupCardOf(s)).toEqual({ mouse: 'x'.repeat(32), dpi: 1600, cm360: 41.5, gameId: 'valorant' });
  });

  it('cuts the name by code points', () => {
    const s: Settings = { ...DEFAULT_SETTINGS, mice: [{ id: 'default', name: '😀'.repeat(40), dpi: 800 }] };
    expect(setupCardOf(s).mouse).toBe('😀'.repeat(32));
  });
});

function result(state: 'found' | 'edge' | 'flat', cm360: number): FinderEstimate {
  return { state, cm360 } as FinderEstimate;
}

const flicks = () => ({ distanceDeg: [10, 12, 14], mtMs: [300, 320, 340], errDeg: [0.1, -0.1, 0], hit: [1, 1, 1] });
/** A block the estimate keeps (complete, two scored flicks, a return for each). */
const block = (index: number) => ({ index, cm360: 30, unscored: 1, ...flicks(), returns: flicks(), complete: true }) as unknown as FinderBlockRecord;

/** A complete session at 800 dpi and no game (the default settings' setup), played `i` seconds in. */
function session(i: number, over: Partial<FinderSession> = {}): FinderSession {
  return {
    id: `fs-${i}`,
    at: new Date(1_700_000_000_000 + i * 1000).toISOString(),
    rules: FINDER_RULES,
    seed: i,
    centre: 34,
    ratio: 1.24,
    values: [],
    order: [],
    warmupLogId: null,
    blocks: Array.from({ length: BLOCKS_PER_SESSION }, (_, b) => block(b)),
    result: null,
    mouseId: 'default',
    dpi: 800,
    raw: true,
    gameId: null,
    ...over,
  };
}

describe('finderCardOf', () => {
  /** Valorant at 800 dpi. */
  const VAL800: Settings = { ...DEFAULT_SETTINGS, gameId: 'valorant' };

  it('is null with no sessions', () => {
    expect(finderCardOf([], DEFAULT_SETTINGS)).toBeNull();
  });

  it("takes the newest current-rules session's result of the settings' setup (oldest first, as the store lists them)", () => {
    const sessions = [session(1, { result: result('flat', 20) }), session(2, { result: result('found', 34.04) })];
    expect(finderCardOf(sessions, DEFAULT_SETTINGS)).toEqual({ state: 'found', cm360: 34.04 });
  });

  it('ignores a newer session of older rules', () => {
    const sessions = [session(1, { result: result('found', 34.04) }), session(2, { rules: FINDER_RULES - 1, result: result('edge', 60) })];
    expect(finderCardOf(sessions, DEFAULT_SETTINGS)).toEqual({ state: 'found', cm360: 34.04 });
    expect(finderCardOf([sessions[1]], DEFAULT_SETTINGS)).toBeNull();
  });

  it('34.0 found at 800 dpi Valorant, one 1600 dpi edge, back to 800: the card shows 34.0 found, as the dashboard and home do', () => {
    const sessions = [
      session(1, { gameId: 'valorant', result: result('found', 34.0) }),
      session(2, { gameId: 'valorant', dpi: 1600, result: result('edge', 52.28) }),
    ];
    expect(finderCardOf(sessions, VAL800)).toEqual({ state: 'found', cm360: 34.0 });
    // at 1600 dpi it is the edge; at another game, nothing
    const at1600: Settings = { ...VAL800, mice: [{ id: 'default', name: 'mouse', dpi: 1600 }] };
    expect(finderCardOf(sessions, at1600)).toEqual({ state: 'edge', cm360: 52.28 });
    expect(finderCardOf(sessions, { ...VAL800, gameId: 'cs2' })).toBeNull();
  });
});

describe('avatarTint', () => {
  const tints: string[] = [theme.green, theme.blue, theme.yellow, theme.purple, theme.cyan, theme.orange];

  it('is stable and one of the six colours', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const h = `player_${i}`;
      expect(avatarTint(h)).toBe(avatarTint(h));
      expect(tints).toContain(avatarTint(h));
      seen.add(avatarTint(h));
    }
    expect(seen.size).toBe(6);
  });

  it('hashes with FNV-1a', () => {
    // FNV-1a 32-bit of "a" is 0xe40c292c = 3826002220; 3826002220 % 6 = 4.
    expect(avatarTint('a')).toBe(tints[4]);
  });
});
