import { describe, expect, it } from 'vitest';
import { GAMES, formatSens, getGame, sensFromCm360 } from '../../sens';
import { DEFAULT_SETTINGS } from '../../store';
import {
  CONVERT_DEFAULT,
  CONVERT_TITLE,
  convertDescription,
  convertHref,
  convertImageModel,
  convertView,
  inputFromQuery,
  positiveOf,
  prefillOf,
  queryOf,
} from './logic';

describe('positiveOf', () => {
  it('reads plain numbers and a comma decimal, nothing else', () => {
    expect(positiveOf('0.4')).toBe(0.4);
    expect(positiveOf(' 800 ')).toBe(800);
    expect(positiveOf('0,4')).toBe(0.4);
    expect(positiveOf('.5')).toBe(0.5);
    for (const bad of ['', '0', '-1', 'abc', '1e3', '0x10', 'Infinity', '1.2.3']) expect(positiveOf(bad), bad).toBeNull();
  });
});

describe('inputFromQuery', () => {
  it('is null without game, sens or dpi', () => {
    expect(inputFromQuery({})).toBeNull();
    expect(inputFromQuery({ foo: '1' })).toBeNull();
  });
  it('reads what is linked', () => {
    expect(inputFromQuery({ game: 'cs2', sens: '1.2', dpi: '400' })).toEqual({ game: 'cs2', sens: '1.2', dpi: '400' });
    expect(inputFromQuery({ game: 'nope', sens: '1' })).toEqual({ game: 'valorant', sens: '1', dpi: '' });
    expect(inputFromQuery({ game: ['cs2', 'apex'] })?.game).toBe('cs2');
    expect(inputFromQuery({ game: 'cs2', sens: ' 1.2 ', dpi: '4' })?.sens).toBe('1.2');
    expect(inputFromQuery({ game: 'cs2', sens: '1'.repeat(17), dpi: '4' })?.sens).toBe('');
  });
});

describe('queryOf and convertHref', () => {
  it('writes game, sens, dpi in that order, encoded', () => {
    expect(queryOf({ game: 'cs2', sens: '1.2', dpi: '400' })).toBe('game=cs2&sens=1.2&dpi=400');
    expect(convertHref({ game: 'cs2', sens: '1.2', dpi: '400' })).toBe('/convert?game=cs2&sens=1.2&dpi=400');
    const q = queryOf({ game: 'cs2', sens: 'a&b', dpi: '4 0' });
    expect(q).not.toContain('a&b');
    expect(q).not.toContain(' ');
    expect(new URLSearchParams(q).get('sens')).toBe('a&b');
  });
});

describe('prefillOf', () => {
  it('is the default without settings', () => {
    expect(prefillOf(null)).toEqual(CONVERT_DEFAULT);
  });
  it("is the player's game, dpi and the sens that gives their cm/360", () => {
    const s = { ...DEFAULT_SETTINGS, gameId: 'apex', cm360: 30, mice: [{ id: 'm', name: 'm', dpi: 1600 }], activeMouseId: 'm' };
    expect(prefillOf(s)).toEqual({ game: 'apex', dpi: '1600', sens: formatSens(sensFromCm360(getGame('apex')!, 30, 1600)) });
  });
  it('reads Valorant for no game or an unknown one', () => {
    expect(prefillOf({ ...DEFAULT_SETTINGS, gameId: null }).game).toBe('valorant');
    expect(prefillOf({ ...DEFAULT_SETTINGS, gameId: 'gone' }).game).toBe('valorant');
  });
});

describe('convertView', () => {
  const view = convertView({ game: 'cs2', sens: '1.2', dpi: '400' });
  it('converts over GAMES', () => {
    expect(view.cm360).toBe('86.6');
    expect(view.in360).toBe('34.09');
    expect(view.rows.map((r) => r.id)).toEqual(GAMES.map((g) => g.id));
    const row = (id: string) => view.rows.find((r) => r.id === id)!;
    expect(row('cs2').from).toBe(true);
    expect(row('cs2').sens).toBe('1.2');
    expect(view.rows.filter((r) => r.from)).toHaveLength(1);
    expect(row('valorant').sens).toBe('0.377');
    expect(row('fortnite').unit).toBe('%');
    expect(row('cs2').unit).toBe('');
    for (const r of view.rows) expect(r.provisional, r.id).toBe(['valorant', 'siege', 'overwatch2', 'fortnite'].includes(r.id));
    for (const r of view.rows) expect(r.source).toBe(getGame(r.id)!.source);
    expect(view.sourceProvisional).toBe(false);
    expect(convertView({ game: 'valorant', sens: '0.4', dpi: '800' }).sourceProvisional).toBe(true);
  });

  it('shows dashes for bad input, never NaN, Infinity or an exponent', () => {
    const tiny = '0.00000000000001';
    const bad = [
      { sens: '', dpi: '800' },
      { sens: 'abc', dpi: '800' },
      { sens: '0', dpi: '800' },
      { sens: '20000', dpi: '800' },
      { sens: '1e-300', dpi: '800' },
      { sens: tiny, dpi: '800' },
      { sens: '1', dpi: '200000' },
      { sens: '1', dpi: tiny },
      { sens: tiny, dpi: tiny },
      { sens: '1', dpi: '' },
    ];
    for (const b of bad) {
      const v = convertView({ game: 'cs2', ...b });
      expect(v.cm360, JSON.stringify(b)).toBe('-');
      expect(v.in360).toBe('-');
      for (const r of v.rows) expect(r.sens).toBe('-');
      expect(JSON.stringify(v)).not.toMatch(/NaN|Infinity|e[+-]\d/);
    }
  });

  it('keeps the edges of the ranges, with no exponent', () => {
    for (const [sens, dpi] of [['0.001', '1'], ['10000', '100000'], ['10000', '1'], ['0.001', '100000']]) {
      const v = convertView({ game: 'siege', sens, dpi });
      expect(v.cm360, `${sens} ${dpi}`).not.toBe('-');
      expect(JSON.stringify(v)).not.toMatch(/NaN|Infinity|e[+-]\d/);
    }
  });
});

describe('convertImageModel', () => {
  it('is null when nothing can be shown', () => {
    expect(convertImageModel({ game: 'cs2', sens: 'abc', dpi: '800' })).toBeNull();
    expect(convertImageModel({ game: 'cs2', sens: '1', dpi: '' })).toBeNull();
  });
  it('holds the source setup and the other games, each provisional one marked', () => {
    const m = convertImageModel({ game: 'cs2', sens: '1.2', dpi: '400' })!;
    expect(m).toMatchObject({ game: 'Counter-Strike 2', sens: '1.2', dpi: '400', cm360: '86.6', cm360Provisional: false });
    expect(m.others.map((o) => o.name)).toEqual(GAMES.filter((g) => g.id !== 'cs2').map((g) => g.name));
    expect(m.others.filter((o) => o.provisional).map((o) => o.name)).toEqual(['Valorant', 'Rainbow Six Siege', 'Overwatch 2', 'Fortnite']);
    expect(m.others.find((o) => o.name === 'Fortnite')!.unit).toBe('%');
  });
  it('marks a cm/360 that rests on a provisional yaw', () => {
    const m = convertImageModel({ game: 'valorant', sens: '0.4', dpi: '800' })!;
    expect(m.cm360Provisional).toBe(true);
    expect(m.others.find((o) => o.name === 'Valorant')).toBeUndefined();
  });
});

describe('title and description', () => {
  it('names the page and the games', () => {
    expect(CONVERT_TITLE).toBe('Sens converter · aimVer');
    const d = convertDescription();
    for (const g of GAMES) expect(d).toContain(g.name);
    expect(d).toContain('cm/360');
  });
});
