import { describe, expect, it } from 'vitest';
import { cm360FromSens, getGame } from '../../sens';
import { DEFAULT_SETTINGS, activeMouse, type Settings } from '../../store';
import {
  addMouse,
  applyGameSens,
  displayedSens,
  formatCm360,
  formatSens,
  parseBounded,
  parsePositive,
  removeMouse,
  selectGame,
  setCm360,
  setDpi,
  setFov,
  setInGameSens,
  switchMouse,
} from './logic';

const fresh = (): Settings => structuredClone(DEFAULT_SETTINGS);
const valorant = () => getGame('valorant')!;

describe('parsePositive', () => {
  it('rejects empty, non-numbers, zero, negatives and infinity', () => {
    for (const bad of ['', '  ', 'abc', '0', '-3', 'Infinity', 'NaN', '1e999']) expect(parsePositive(bad)).toBeNull();
  });
  it('accepts positive numbers', () => {
    expect(parsePositive('800')).toBe(800);
    expect(parsePositive(' 0.35 ')).toBe(0.35);
  });
});

describe('parseBounded', () => {
  it('enforces the range', () => {
    expect(parseBounded('0', 0, 1)).toBe(0);
    expect(parseBounded('1.5', 0, 1)).toBeNull();
    expect(parseBounded('-1', 0, 10)).toBeNull();
    expect(parseBounded('x', 0, 10)).toBeNull();
    expect(parseBounded('', 0, 10)).toBeNull();
  });
});

describe('applyGameSens', () => {
  it('sets game, cm360 from the active dpi and the game fov', () => {
    const s = fresh();
    s.fov = 70;
    const out = applyGameSens(s, 'valorant', 0.35);
    expect(out.gameId).toBe('valorant');
    expect(out.cm360).toBeCloseTo(46.65, 1);
    expect(out.fov).toBe(valorant().fov.default);
  });
  it('leaves settings unchanged for bad input or an unknown game', () => {
    const s = fresh();
    expect(applyGameSens(s, 'valorant', 0)).toEqual(s);
    expect(applyGameSens(s, 'valorant', NaN)).toEqual(s);
    expect(applyGameSens(s, 'nope', 1)).toEqual(s);
  });
  it('does not mutate its argument', () => {
    const s = fresh();
    const copy = structuredClone(s);
    applyGameSens(s, 'valorant', 0.35);
    switchMouse(s, 'default');
    addMouse(s, 'x', 400);
    removeMouse(s, 'default');
    setDpi(s, 'default', 400);
    setCm360(s, 20);
    setFov(s, 90);
    selectGame(s, 'siege');
    setInGameSens(s, 1);
    expect(s).toEqual(copy);
  });
});

describe('mice', () => {
  const two = (): Settings => addMouse(applyGameSens(fresh(), 'valorant', 0.35), 'high', 1600);

  it('addMouse appends a unique profile and does not select it', () => {
    const s = two();
    expect(s.mice).toHaveLength(2);
    expect(new Set(s.mice.map((m) => m.id)).size).toBe(2);
    expect(s.activeMouseId).toBe('default');
    expect(addMouse(s, 'bad', 0)).toEqual(s);
    expect(addMouse(s, 'bad', NaN)).toEqual(s);
  });

  it('switchMouse keeps cm360 and halves the displayed sens at double dpi', () => {
    const s = two();
    const before = displayedSens(s)!;
    const out = switchMouse(s, s.mice[1].id);
    expect(out.cm360).toBe(s.cm360);
    expect(displayedSens(out)!).toBeCloseTo(before / 2, 10);
    expect(displayedSens(out)!).toBeCloseTo(0.175, 3);
  });

  it('switchMouse ignores an unknown id', () => {
    const s = two();
    expect(switchMouse(s, 'nope')).toEqual(s);
  });

  it('removeMouse refuses the last mouse', () => {
    const s = fresh();
    expect(removeMouse(s, 'default')).toEqual(s);
  });

  it('removing the active mouse activates the first remaining one', () => {
    const s = switchMouse(two(), two().mice[1].id);
    const out = removeMouse(s, s.activeMouseId);
    expect(out.mice).toHaveLength(1);
    expect(out.activeMouseId).toBe(out.mice[0].id);
    expect(out.mice[0].id).toBe('default');
  });

  it('removing an inactive mouse keeps the active one', () => {
    const s = two();
    const out = removeMouse(s, s.mice[1].id);
    expect(out.activeMouseId).toBe('default');
    expect(out.mice).toHaveLength(1);
  });

  it('setDpi changes the profile, keeps cm360, rejects invalid dpi', () => {
    const s = two();
    const out = setDpi(s, 'default', 400);
    expect(activeMouse(out).dpi).toBe(400);
    expect(out.cm360).toBe(s.cm360);
    expect(setDpi(s, 'default', 0)).toEqual(s);
  });
});

describe('displayedSens', () => {
  it('is null with no game', () => {
    expect(displayedSens(fresh())).toBeNull();
  });
  it('round-trips with cm360FromSens', () => {
    const s = applyGameSens(fresh(), 'valorant', 0.35);
    expect(cm360FromSens(valorant(), displayedSens(s)!, 800)).toBeCloseTo(s.cm360, 8);
  });
  it('is null rather than throwing on a corrupt cm360', () => {
    const s = { ...applyGameSens(fresh(), 'valorant', 0.35), cm360: NaN };
    expect(displayedSens(s)).toBeNull();
  });
});

describe('sens editing', () => {
  it('setCm360 updates cm360 only for valid input', () => {
    const s = fresh();
    expect(setCm360(s, 40).cm360).toBe(40);
    expect(setCm360(s, -1)).toEqual(s);
  });
  it('setInGameSens keeps the fov', () => {
    let s = selectGame(fresh(), 'siege');
    s = setFov(s, 75);
    const out = setInGameSens(s, 2);
    expect(out.fov).toBe(75);
    expect(displayedSens(out)).toBeCloseTo(2, 8);
    expect(setInGameSens(fresh(), 2)).toEqual(fresh());
  });
  it('selectGame keeps cm360 and takes the game default fov', () => {
    const s = fresh();
    const out = selectGame(s, 'siege');
    expect(out.cm360).toBe(s.cm360);
    expect(out.fov).toBe(60);
    expect(selectGame(out, null).gameId).toBeNull();
    expect(selectGame(s, 'nope')).toEqual(s);
  });
  it('setFov clamps to the game range and ignores fixed-fov games', () => {
    const siege = selectGame(fresh(), 'siege');
    expect(setFov(siege, 200).fov).toBe(90);
    expect(setFov(siege, 10).fov).toBe(60);
    expect(setFov(siege, 75).fov).toBe(75);
    const val = selectGame(fresh(), 'valorant');
    expect(setFov(val, 90)).toEqual(val);
    expect(setFov(fresh(), 90).fov).toBe(90);
    expect(setFov(fresh(), 0)).toEqual(fresh());
    expect(setFov(fresh(), 180)).toEqual(fresh());
  });
});

describe('formatting', () => {
  it('cm360 has one decimal', () => {
    expect(formatCm360(46.653)).toBe('46.7');
    expect(formatCm360(34)).toBe('34.0');
  });
  it('sens has three significant digits without trailing zeros', () => {
    expect(formatSens(0.175)).toBe('0.175');
    expect(formatSens(0.35)).toBe('0.35');
    expect(formatSens(2)).toBe('2');
    expect(formatSens(1.23456)).toBe('1.23');
  });
});
