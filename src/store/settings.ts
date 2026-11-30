export interface MouseProfile { id: string; name: string; dpi: number }
export interface CrosshairSettings {
  color: string;
  outline: { on: boolean; opacity: number; thickness: number };
  dot: { on: boolean; size: number; opacity: number };
  inner: { on: boolean; length: number; thickness: number; offset: number; opacity: number };
}
export interface Settings {
  gameId: string | null;
  cm360: number;
  fov: number;
  mice: MouseProfile[];
  activeMouseId: string;
  crosshair: CrosshairSettings;
  sound: { volume: number; muted: boolean };
  durationMs: 15000 | 30000 | 60000;
}

const KEY = 'aimver.settings.v1';

export const DEFAULT_SETTINGS: Settings = {
  gameId: null,
  cm360: 34,
  fov: 103,
  mice: [{ id: 'default', name: 'mouse', dpi: 800 }],
  activeMouseId: 'default',
  crosshair: {
    color: '#98c379',
    outline: { on: true, opacity: 0.5, thickness: 1 },
    dot: { on: false, size: 2, opacity: 1 },
    inner: { on: true, length: 5, thickness: 2, offset: 2, opacity: 1 },
  },
  sound: { volume: 0.6, muted: false },
  durationMs: 30000,
};

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const str = (v: unknown, d: string): string => (typeof v === 'string' ? v : d);
const unit = (v: unknown, d: number): number => (typeof v === 'number' && v >= 0 && v <= 1 ? v : d);
const sub = (v: unknown): Obj => (isObj(v) ? v : {});

function mice(v: unknown): MouseProfile[] {
  if (!Array.isArray(v)) return DEFAULT_SETTINGS.mice;
  const out: MouseProfile[] = [];
  for (const m of v) {
    if (isObj(m) && typeof m.id === 'string' && typeof m.name === 'string' && typeof m.dpi === 'number' && m.dpi > 0 && Number.isFinite(m.dpi)) {
      out.push({ id: m.id, name: m.name, dpi: m.dpi });
    }
  }
  return out.length > 0 ? out : DEFAULT_SETTINGS.mice;
}

function crosshair(v: unknown): CrosshairSettings {
  const d = DEFAULT_SETTINGS.crosshair;
  const c = sub(v);
  const o = sub(c.outline);
  const dot = sub(c.dot);
  const i = sub(c.inner);
  return {
    color: str(c.color, d.color),
    outline: { on: bool(o.on, d.outline.on), opacity: unit(o.opacity, d.outline.opacity), thickness: num(o.thickness, d.outline.thickness) },
    dot: { on: bool(dot.on, d.dot.on), size: num(dot.size, d.dot.size), opacity: unit(dot.opacity, d.dot.opacity) },
    inner: {
      on: bool(i.on, d.inner.on),
      length: num(i.length, d.inner.length),
      thickness: num(i.thickness, d.inner.thickness),
      offset: num(i.offset, d.inner.offset),
      opacity: unit(i.opacity, d.inner.opacity),
    },
  };
}

function merge(raw: unknown): Settings {
  const r = sub(raw);
  const d = DEFAULT_SETTINGS;
  const list = mice(r.mice);
  const active = typeof r.activeMouseId === 'string' && list.some((m) => m.id === r.activeMouseId) ? r.activeMouseId : list[0].id;
  const s = sub(r.sound);
  const dur = r.durationMs;
  return {
    gameId: typeof r.gameId === 'string' ? r.gameId : null,
    cm360: num(r.cm360, d.cm360),
    fov: num(r.fov, d.fov),
    mice: list,
    activeMouseId: active,
    crosshair: crosshair(r.crosshair),
    sound: { volume: unit(s.volume, d.sound.volume), muted: bool(s.muted, d.sound.muted) },
    durationMs: dur === 15000 || dur === 30000 || dur === 60000 ? dur : d.durationMs,
  };
}

export function loadSettings(): Settings {
  try {
    const text = localStorage.getItem(KEY);
    if (text === null) return merge(null);
    return merge(JSON.parse(text));
  } catch {
    return merge(null);
  }
}

export function saveSettings(s: Settings): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

export function activeMouse(s: Settings): MouseProfile {
  return s.mice.find((m) => m.id === s.activeMouseId) ?? s.mice[0];
}
