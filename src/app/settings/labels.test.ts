import { describe, expect, it } from 'vitest';
import { COLOUR_BLIND, HIT_SOUNDS, MAP_THEMES, MENU_SOUNDS, START_MODES } from '../../store';
import { labelCaseOk } from '../copy';
import { SETTINGS_TABS } from './logic';
import { COLOUR_BLIND_LABEL, HIT_SOUND_LABEL, MAP_THEME_LABEL, MENU_SOUND_LABEL, SETTING_HINTS, SFX_LABEL, SHADING_LABEL, START_LABEL, TAB_LABEL } from './labels';

describe('settings labels', () => {
  it('each map covers its value list', () => {
    expect(Object.keys(TAB_LABEL)).toEqual([...SETTINGS_TABS]);
    expect(Object.keys(START_LABEL)).toEqual([...START_MODES]);
    expect(Object.keys(MAP_THEME_LABEL)).toEqual([...MAP_THEMES]);
    expect(Object.keys(COLOUR_BLIND_LABEL)).toEqual([...COLOUR_BLIND]);
    expect(Object.keys(HIT_SOUND_LABEL)).toEqual([...HIT_SOUNDS]);
    expect(Object.keys(MENU_SOUND_LABEL)).toEqual([...MENU_SOUNDS]);
    expect(Object.keys(SHADING_LABEL)).toEqual(['lit', 'flat']);
    expect(Object.keys(SFX_LABEL)).toEqual(['hit', 'move', 'confirm', 'back']);
  });

  it('names the options as the brief says', () => {
    expect(Object.values(TAB_LABEL)).toEqual(['general', 'sens', 'crosshair', 'display', 'sound']);
    expect(START_LABEL).toEqual({ 'first shot': 'shoot to start', countdown: '3, 2, 1' });
    expect(MAP_THEME_LABEL.aimver).toBe('aimVer');
    expect(MAP_THEME_LABEL['white room']).toBe('white room');
  });

  it('every label is lowercase', () => {
    for (const map of [TAB_LABEL, START_LABEL, MAP_THEME_LABEL, COLOUR_BLIND_LABEL, HIT_SOUND_LABEL, MENU_SOUND_LABEL, SHADING_LABEL, SFX_LABEL]) {
      for (const text of Object.values(map)) expect(labelCaseOk(text), text).toBe(true);
    }
  });

  it('the hints that were wrong or vague say what the setting does', () => {
    expect(SETTING_HINTS.dpi).toBe('the dpi your mouse is set to');
    expect('mice' in SETTING_HINTS || 'newMouse' in SETTING_HINTS).toBe(false);
    expect(SETTING_HINTS.crosshairColour).toBe('colour of the lines and dot');
    expect(SETTING_HINTS.sens).not.toBe('your sens in the game');
    for (const id of ['innerOpacity', 'dotOpacity', 'outlineOpacity'] as const) expect(SETTING_HINTS[id]).toMatch(/^how solid /);
  });

  it('every hint is short, lowercase, with no full stop at the end', () => {
    expect(SETTING_HINTS.start).toBe('starts on your first shot, or after a 3 second countdown');
    for (const [id, h] of Object.entries(SETTING_HINTS)) {
      expect(h.length, id).toBeGreaterThan(0);
      expect(h.length, h).toBeLessThanOrEqual(64);
      expect(labelCaseOk(h), h).toBe(true);
      expect(h, h).not.toMatch(/\.(?!\d)|!|\?|;/);
      // descriptive, never an imperative
      expect(h, h).not.toMatch(/^(pick|add|lower|listen|turn|choose|set|use|click)\b/);
    }
  });
});
