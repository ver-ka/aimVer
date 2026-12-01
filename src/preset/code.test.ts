import { describe, expect, it } from 'vitest';
import { BUILTIN_PRESETS } from './builtin';
import { CODE_MAX_LENGTH, decodePreset, encodePreset } from './code';
import { defaultStep } from './repair';
import { DRILL_IDS } from '../sim';
import type { Preset } from './types';

const NOW = '2026-12-01T10:00:00.000Z';
const twelve = (): Preset => ({
  id: 'x',
  name: 'twelve steps',
  steps: Array.from({ length: 12 }, (_, i) => ({ ...defaultStep(DRILL_IDS[i % 4]), durationMs: 5000 + i * 1000 })),
  createdAt: NOW,
  updatedAt: NOW,
});
const strip = ({ name, steps }: Preset) => ({ name, steps });
const b64 = (s: string) => 'aimver1.' + Buffer.from(s).toString('base64url');

describe('share code', () => {
  it('starts with aimver1. and is URL-safe text', () => {
    const c = encodePreset(BUILTIN_PRESETS[0]);
    expect(c).toMatch(/^aimver1\.[A-Za-z0-9_-]+$/);
  });
  it('matches the platform base64url', () => {
    const p = twelve();
    const body = encodePreset(p).slice(8);
    const json = Buffer.from(body, 'base64url').toString('utf8');
    expect(JSON.parse(json)).toMatchObject({ v: 1, rules: 3, name: p.name });
    expect(Buffer.from(json).toString('base64url')).toBe(body);
  });
  it('round-trips the built-ins and a 12-step preset', () => {
    for (const p of [...BUILTIN_PRESETS, twelve()]) {
      const back = decodePreset(encodePreset(p), 'new', NOW);
      expect(back && strip(back)).toEqual(strip(p));
      expect(back).toMatchObject({ id: 'new', createdAt: NOW, updatedAt: NOW });
      expect(back).not.toHaveProperty('builtin');
    }
  });
  it('round-trips unicode names', () => {
    const p = { ...twelve(), name: 'aim é中\u{1F600}' };
    expect(decodePreset(encodePreset(p), 'n', NOW)?.name).toBe(p.name);
  });
  it('returns null without throwing on bad codes', () => {
    const good = encodePreset(twelve());
    const bad: unknown[] = [
      '', 'aimver1.', good.slice(0, 30), good.slice(0, -1) + '!', 'x'.repeat(100), 'aimver2.' + good.slice(8), good.slice(8),
      'aimver1.' + '@@@@', 'aimver1.' + 'A'.repeat(CODE_MAX_LENGTH), good + good,
      b64('not json'), b64('[1,2]'), b64('"str"'), b64('null'), b64('5'), b64('{}'), b64('{"steps":[]}'),
      'aimver1.' + Buffer.from([0xff, 0xfe, 0xfd]).toString('base64url'), 'aimver1.A', 'aimver1.AAAAA',
      null, undefined, 5, {}, 'aimver1.=' , 'aimver1.ab==',
    ];
    for (const c of bad) expect(decodePreset(c as string, 'i', NOW)).toBeNull();
  });
  it('rejects over-length codes before decoding', () => {
    const ok = 'aimver1.' + 'A'.repeat(CODE_MAX_LENGTH - 8);
    expect(ok).toHaveLength(CODE_MAX_LENGTH);
    expect(() => decodePreset(ok, 'i', NOW)).not.toThrow();
    expect(decodePreset(ok + 'A', 'i', NOW)).toBeNull();
  });
  it('survives deeply nested JSON', () => {
    expect(() => decodePreset(b64('['.repeat(10000) + ']'.repeat(10000)), 'i', NOW)).not.toThrow();
    expect(() => decodePreset(b64('{"steps":' + '['.repeat(9000) + ']'.repeat(9000) + '}'), 'i', NOW)).not.toThrow();
  });
  it('repairs out-of-bounds values instead of rejecting', () => {
    const json = JSON.stringify({ v: 1, rules: 1, name: '  ' + 'n'.repeat(80), steps: [{ drill: 'flicks', durationMs: 9e9, params: { radius: 99, distance: -3 }, modifiers: { lifetimeMs: 1 } }, { drill: 'zzz' }] });
    const p = decodePreset(b64(json), 'i', NOW);
    expect(p?.name).toHaveLength(32);
    expect(p?.steps[0]).toMatchObject({ drill: 'flicks', durationMs: 120000, modifiers: { lifetimeMs: null } });
    expect(p?.steps[1].drill).toBe('gridshot');
  });
  it('does not take id, dates or builtin from the code', () => {
    const json = JSON.stringify({ id: 'evil', builtin: true, createdAt: '2020-01-01T00:00:00Z', name: 'a', steps: [{}] });
    const p = decodePreset(b64(json), 'mine', NOW);
    expect(p).toMatchObject({ id: 'mine', createdAt: NOW });
    expect(p).not.toHaveProperty('builtin');
  });
});
