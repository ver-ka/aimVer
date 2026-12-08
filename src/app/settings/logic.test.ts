import { describe, expect, it } from 'vitest';
import { cm360FromSens, getGame } from '../../sens';
import { CM360_MAX, CM360_MIN, DPI_MAX, DPI_MIN, FREE_FOV_MAX, FREE_FOV_MIN } from './bounds';
import { MODE_TARGET } from '../../render/display';
import { DEFAULT_DISPLAY, DEFAULT_SETTINGS, activeMouse, type Settings } from '../../store';
import {
  addMouse,
  applyGameSens,
  displayedSens,
  formatCm360,
  formatSens,
  parseBounded,
  settingsHref,
  SETTINGS_TABS,
  settingsTab,
  parsePositive,
  radioStep,
  removeMouse,
  renameMouse,
  mouseLabel,
  resetDisplay,
  setColourBlind,
  setMapColour,
  setMapTheme,
  setOutlineColour,
  setOutlineWidth,
  setTargetColour,
  withMap,
  setVolume,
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
    renameMouse(s, 'default', 'x');
    setVolume(s, 0.2);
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
    expect(setFov(fresh(), FREE_FOV_MIN).fov).toBe(FREE_FOV_MIN);
    expect(setFov(fresh(), FREE_FOV_MAX).fov).toBe(FREE_FOV_MAX);
    expect(setFov(fresh(), FREE_FOV_MIN - 0.01)).toEqual(fresh());
    expect(setFov(fresh(), FREE_FOV_MAX + 0.01)).toEqual(fresh());
    expect(setFov(fresh(), 1e308)).toEqual(fresh());
    expect(setFov(siege, NaN)).toEqual(siege);
  });
});

describe('formatting', () => {
  it('cm360 has one decimal', () => {
    expect(formatCm360(46.653)).toBe('46.7');
    expect(formatCm360(34)).toBe('34.0');
  });
  it('sens has three decimals without trailing zeros', () => {
    expect(formatSens(0.175)).toBe('0.175');
    expect(formatSens(0.35)).toBe('0.35');
    expect(formatSens(2)).toBe('2');
    expect(formatSens(1.234)).toBe('1.234');
    expect(formatSens(1.23456)).toBe('1.235');
    expect(formatSens(12.345)).toBe('12.345');
    expect(formatSens(123.4)).toBe('123.4');
    expect(formatSens(0.0175)).toBe('0.018');
  });
});

describe('bounds', () => {
  const game = fresh();
  const val = () => applyGameSens(fresh(), 'valorant', 0.35);

  it('cm360 accepts the bounds and rejects just outside them or absurd values', () => {
    expect(setCm360(game, CM360_MIN).cm360).toBe(CM360_MIN);
    expect(setCm360(game, CM360_MAX).cm360).toBe(CM360_MAX);
    for (const bad of [CM360_MIN - 0.001, CM360_MAX + 0.001, 1e308, 1e-320, Infinity, NaN, 0, -1]) {
      expect(setCm360(game, bad)).toEqual(game);
    }
  });

  it('dpi accepts the bounds and rejects outside them', () => {
    expect(setDpi(game, 'default', DPI_MIN).mice[0].dpi).toBe(DPI_MIN);
    expect(setDpi(game, 'default', DPI_MAX).mice[0].dpi).toBe(DPI_MAX);
    for (const bad of [DPI_MIN - 0.01, DPI_MAX + 1, 1e308, 1e-320, NaN]) {
      expect(setDpi(game, 'default', bad)).toEqual(game);
      expect(addMouse(game, 'x', bad)).toEqual(game);
    }
    expect(addMouse(game, 'x', DPI_MIN).mice).toHaveLength(2);
    expect(addMouse(game, 'x', DPI_MAX).mice).toHaveLength(2);
  });

  it('applyGameSens rejects sens whose cm360 is out of range or not finite', () => {
    for (const bad of [1e308, 1e-320, 1e-9, 1e9]) {
      expect(applyGameSens(fresh(), 'valorant', bad)).toEqual(fresh());
      expect(setInGameSens(val(), bad)).toEqual(val());
    }
  });

  it('applyGameSens accepts sens landing exactly on each cm360 bound', () => {
    const valo = valorant();
    // Floating point makes the exact bound itself unreachable through sens, so land a hair inside it.
    for (const cm of [CM360_MIN + 1e-6, CM360_MAX - 1e-6]) {
      const sens = (360 * 2.54) / (valo.yaw * 800 * cm);
      expect(applyGameSens(fresh(), 'valorant', sens).cm360).toBeCloseTo(cm, 6);
    }
    const lo = (360 * 2.54) / (valo.yaw * 800 * (CM360_MIN - 0.01));
    expect(applyGameSens(fresh(), 'valorant', lo)).toEqual(fresh());
    const hi = (360 * 2.54) / (valo.yaw * 800 * (CM360_MAX + 0.01));
    expect(applyGameSens(fresh(), 'valorant', hi)).toEqual(fresh());
  });

  it('volume is kept within 0 to 1', () => {
    expect(setVolume(fresh(), 0).sound.volume).toBe(0);
    expect(setVolume(fresh(), 1).sound.volume).toBe(1);
    for (const bad of [-0.01, 1.01, NaN, Infinity]) expect(setVolume(fresh(), bad)).toEqual(fresh());
  });

  it('parseBounded accepts exact bounds only', () => {
    expect(parseBounded('50', 50, 100)).toBe(50);
    expect(parseBounded('100', 50, 100)).toBe(100);
    expect(parseBounded('49.99', 50, 100)).toBeNull();
    expect(parseBounded('100.01', 50, 100)).toBeNull();
  });
});

describe('renameMouse', () => {
  it('trims and falls back to Mouse for an empty name', () => {
    const s = fresh();
    expect(renameMouse(s, 'default', '  g pro  ').mice[0].name).toBe('g pro');
    expect(renameMouse(s, 'default', '').mice[0].name).toBe('mouse');
    expect(renameMouse(s, 'default', '   ').mice[0].name).toBe('mouse');
    expect(s.mice[0].name).toBe('mouse');
  });
});

describe('display', () => {
  it('setColourBlind sets the mode\'s target colour', () => {
    for (const m of ['protanopia', 'deuteranopia', 'tritanopia'] as const) {
      const next = setColourBlind(fresh(), m);
      expect(next.display.colourBlind).toBe(m);
      expect(next.display.target.colour).toBe(MODE_TARGET[m]);
    }
    const back = setColourBlind(setColourBlind(fresh(), 'tritanopia'), 'none');
    expect(back.display.colourBlind).toBe('none');
    expect(back.display.target.colour).toBe('#e06c75');
  });

  it('setColourBlind on the mode already picked changes nothing, a custom colour included', () => {
    const custom = setTargetColour(fresh(), '#00ffff');
    expect(setColourBlind(custom, 'none')).toBe(custom);
    const tritan = setTargetColour(setColourBlind(fresh(), 'tritanopia'), '#123456');
    expect(setColourBlind(tritan, 'tritanopia')).toBe(tritan);
  });

  it('setColourBlind back to none keeps a colour the player chose', () => {
    // chosen after the mode
    const chosen = setColourBlind(setTargetColour(setColourBlind(fresh(), 'protanopia'), '#00ffff'), 'none');
    expect(chosen.display.colourBlind).toBe('none');
    expect(chosen.display.target.colour).toBe('#00ffff');
    // still the mode's own colour: back to the default red
    const auto = setColourBlind(setColourBlind(fresh(), 'deuteranopia'), 'none');
    expect(auto.display.target.colour).toBe('#e06c75');
    // a mode always sets its own colour
    expect(setColourBlind(setTargetColour(fresh(), '#00ffff'), 'tritanopia').display.target.colour).toBe(MODE_TARGET.tritanopia);
  });

  it('setColourBlind leaves the rest of the display and the input untouched', () => {
    const s = fresh();
    s.display.target.shading = 'flat';
    s.display.map.theme = 'grey';
    const before = structuredClone(s);
    const next = setColourBlind(s, 'protanopia');
    expect(s).toEqual(before);
    expect({ ...next.display, colourBlind: 'none', target: { ...next.display.target, colour: '#e06c75' } }).toEqual(s.display);
  });

  it('resetDisplay restores DEFAULT_DISPLAY only', () => {
    const s = setColourBlind(fresh(), 'deuteranopia');
    s.display.target.outline = { on: true, colour: '#123456', width: 4 };
    s.display.map = { ...s.display.map, theme: 'white room', walls: '#000000', gridOn: false, scenery: false };
    s.cm360 = 41;
    s.sound.volume = 0.2;
    const next = resetDisplay(s);
    expect(next.display).toEqual(DEFAULT_DISPLAY);
    expect({ ...next, display: s.display }).toEqual(s);
    // a copy: editing it later cannot change the defaults
    expect(next.display).not.toBe(DEFAULT_DISPLAY);
    expect(next.display.target).not.toBe(DEFAULT_DISPLAY.target);
    expect(next.display.map).not.toBe(DEFAULT_DISPLAY.map);
  });

  it('colours are stored as lowercase #rrggbb and anything else is ignored', () => {
    expect(setTargetColour(fresh(), '#ABCDEF').display.target.colour).toBe('#abcdef');
    expect(setOutlineColour(fresh(), '#123456').display.target.outline.colour).toBe('#123456');
    expect(setMapColour(fresh(), 'walls', '#FF0000').display.map.walls).toBe('#ff0000');
    for (const bad of ['', 'red', '#fff', '#12345g', '123456', '#1234567']) {
      expect(setTargetColour(fresh(), bad)).toEqual(fresh());
      expect(setOutlineColour(fresh(), bad)).toEqual(fresh());
      expect(setMapColour(fresh(), 'floor', bad)).toEqual(fresh());
    }
  });

  it('a map colour set to null follows the theme again', () => {
    const s = setMapColour(fresh(), 'accent', '#00ff00');
    expect(s.display.map.accent).toBe('#00ff00');
    expect(setMapColour(s, 'accent', null).display.map.accent).toBeNull();
  });

  it('picking a theme clears the custom map colours and keeps the rest', () => {
    let s = fresh();
    for (const key of ['walls', 'floor', 'grid', 'accent'] as const) s = setMapColour(s, key, '#102030');
    s = withMap(s, { gridOn: false, scenery: false });
    s.display.target.shading = 'flat';
    const next = setMapTheme(s, 'light');
    expect(next.display.map).toEqual({ theme: 'light', walls: null, floor: null, grid: null, accent: null, gridOn: false, scenery: false });
    expect({ ...next, display: { ...next.display, map: s.display.map } }).toEqual(s);
    expect(s.display.map.walls).toBe('#102030');
  });

  it('outline width is a whole number from 1 to 4', () => {
    for (const w of [1, 2, 3, 4]) expect(setOutlineWidth(fresh(), w).display.target.outline.width).toBe(w);
    for (const bad of [0, 5, 2.5, NaN]) expect(setOutlineWidth(fresh(), bad)).toEqual(fresh());
  });
});

describe('settings tab links', () => {
  it('opens the tab a link names, else general', () => {
    expect(settingsTab('mouse')).toBe('mouse');
    expect(settingsTab('sound')).toBe('sound');
    expect(settingsTab(null)).toBe('general');
    expect(settingsTab('nope')).toBe('general');
    expect(settingsTab('sens')).toBe('sens');
    expect([...SETTINGS_TABS]).toEqual(['general', 'sens', 'mouse', 'crosshair', 'display', 'sound']);
    expect(settingsHref('mouse')).toBe('/settings?tab=mouse');
    expect(settingsTab(new URLSearchParams(settingsHref('mouse').split('?')[1]).get('tab'))).toBe('mouse');
  });
});

describe('radioStep', () => {
  it('moves down and right to the next radio and up and left to the one before, wrapping at the ends', () => {
    expect(radioStep('ArrowDown', 0, 3)).toBe(1);
    expect(radioStep('ArrowRight', 1, 3)).toBe(2);
    expect(radioStep('ArrowDown', 2, 3)).toBe(0);
    expect(radioStep('ArrowUp', 0, 3)).toBe(2);
    expect(radioStep('ArrowLeft', 2, 3)).toBe(1);
  });

  it('ignores every other key, and a group with no radios', () => {
    for (const key of ['Enter', ' ', 'Tab', 'home', 'a']) expect(radioStep(key, 0, 3)).toBeNull();
    expect(radioStep('ArrowDown', 0, 0)).toBeNull();
  });
});

describe('mouseLabel', () => {
  it('shows a stored name of exactly Mouse (the sentence-case default) as mouse and leaves every other name', () => {
    expect(mouseLabel('Mouse')).toBe('mouse');
    expect(mouseLabel('mouse')).toBe('mouse');
    expect(mouseLabel('MOUSE')).toBe('MOUSE');
    expect(mouseLabel('my mouse')).toBe('my mouse');
  });
});
