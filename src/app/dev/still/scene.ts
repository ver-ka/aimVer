import { FinderBlock, blockConfig } from '../../../finder';
import { DEFAULT_DISPLAY, type DisplaySettings, type MapTheme } from '../../../store';
import { DRILL_IDS, Run, anglesTo, resolveParams, type Aim, type DrillId, type DrillParamsOf, type Target } from '../../../sim';

// The home cards' stills: one scene per drill, the finder and custom mode, drawn by the arena on
// /dev/still/<name> and saved as WebP by scripts/stills.mts. Pure: the same scene every call.
//
// The cards show a still at low opacity behind their text, so each scene is framed for large,
// plain silhouettes: a narrow fov on the targets that say what the drill is, aimed a little off
// them, with the targets kept inside the middle of the frame (a card crops its sides). A card's
// text sits down its left side and its rank at the top right, so the targets keep to the middle
// and the right, clear of both, at 1440 and at 390 (e2e/home.spec.ts checks the files).

export type StillName = DrillId | 'finder' | 'custom';

export const STILL_NAMES: readonly StillName[] = [...DRILL_IDS, 'finder', 'custom'];
/** The still's size in pixels (drawn at devicePixelRatio 1). */
export const STILL_WIDTH = 640;
export const STILL_HEIGHT = 360;
/** WebP quality the page encodes at. */
export const STILL_QUALITY = 0.6;
/** Most bytes a still file may have: 24 KiB. */
export const STILL_BYTES_MAX = 24_576;

/**
 * What one still draws: these targets, seen along `aim` with a vertical fov of `fov` degrees. `health`
 * (switchtrack): each target's health, 0..1 in list order, drawn shaded as in play; absent, all whole.
 */
export interface StillScene {
  targets: readonly Target[];
  aim: Aim;
  fov: number;
  health?: readonly number[];
}

const SEED = 0x5717;
/** Switch flicking's still run: a seed whose first three targets all stand on the right of its area, for the card's text on the left (found by searching seeds from SEED). */
export const STILL_FLICK_SEED = 0x5908;
const RUN_MS = 30000;
/** The turn per mouse count of the clicks below; small, so a turn lands on a target's centre. */
const DEG_PER_COUNT = 0.022;
/** Between two clicks: past the finder's anticipation window. */
const CLICK_MS = 400;

/** A Run or a FinderBlock (or a recorder of a Run's input): driven by mouse moves and clicks at run times. */
export interface Driven {
  readonly aim: Aim;
  move(t: number, dx: number, dy: number): void;
  down(t: number): boolean;
  targets(): readonly Target[];
}

/**
 * `clicks` hits, turned onto with whole mouse counts as a player would, on the targets up in turn
 * (the first, then the second, ...); then a copy of the targets up (a drill moves and reuses its own).
 */
export function stillPlay(d: Driven, clicks: number): Target[] {
  for (let k = 0; k < clicks; k++) {
    const up = d.targets();
    const t = up[k % up.length];
    const a = anglesTo(t.x, t.y, t.z);
    const ms = (k + 1) * CLICK_MS;
    d.move(ms, Math.round((d.aim.yaw - a.yaw) / DEG_PER_COUNT), Math.round((d.aim.pitch - a.pitch) / DEG_PER_COUNT));
    d.down(ms);
  }
  return d.targets().map((t) => ({ ...t }));
}

/** A drill's still run: seeded, not yet played. The hover clips (dev/clip) play on from these. */
export function stillRun<D extends DrillId>(drill: D, params?: Partial<DrillParamsOf[D]>): Run {
  return new Run({ drill, seed: SEED, durationMs: RUN_MS, degPerCount: DEG_PER_COUNT, params });
}

/**
 * How far into its run each drill's still is: hits (`stillPlay`), and for tracking, ms. Flicks' is the hit
 * that brings its fourth outer target (its still adds the centre target from the run's start).
 */
export const STILL_HITS = { gridshot: 54, flicks: 7, precision: 24, clusters: 0 } as const;
export const STILL_TRACKING_MS = 1200;
/**
 * Switch tracking's still: its three lanes this many ms in, one target in each lane and the three
 * about five and seven degrees apart in yaw (10000: yaw -8.0, -3.4 and 3.9). The middle one (in yaw) has
 * been held on for its last STILL_HELD_MS, so that target is part drained. Switch flicking's still is
 * the first three still targets of a run (STILL_FLICK_SEED), none yet held.
 */
export const STILL_STRAFE_MS = 10000;
export const STILL_HELD_MS = 300;

/** A target's yaw, degrees. */
const yawOf = (t: Target): number => anglesTo(t.x, t.y, t.z).yaw;

/**
 * Switchtrack: the button pressed at `from` and held to `to`, the aim put on the centre of the target
 * with id `id` every tick with whole mouse counts (from under 500 ms of it, so it is not killed); then
 * each target's health in list order.
 */
export function stillHold(r: Run, id: number, from: number, to: number): number[] {
  for (let t = from; t <= to; t += 2) {
    r.advance(t);
    const tg = r.targets().find((x) => x.id === id)!;
    const a = anglesTo(tg.x, tg.y, tg.z);
    r.move(t, Math.round((r.aim.yaw - a.yaw) / DEG_PER_COUNT), Math.round((r.aim.pitch - a.pitch) / DEG_PER_COUNT));
    if (t === from) r.down(t);
  }
  r.advance(to);
  return r.targets().map((_, i) => r.liveHealth(i));
}

/**
 * The switching stills' cameras: the line's three targets centred about 65% across the frame and
 * two thirds down, under the card's figures and beside its play link, at 1440 and at 390.
 */
const STRAFE_AIM: Record<'switchtrack' | 'switchflick', Aim> = { switchtrack: { yaw: 10.2, pitch: 7.6 }, switchflick: { yaw: -4.8, pitch: 2.5 } };
const STRAFE_FOV = 30;
/** Switch tracking's three lanes are taller than the old line: wider, so the top target clears the card's rank. */
const TRACK_FOV = 38;

const finderBlock = () => new FinderBlock(blockConfig(SEED, DEG_PER_COUNT));

export function stillScene(name: StillName): StillScene {
  switch (name) {
    // Fifty-four hits in, the three targets stand in the grid's right column: framed down the card's
    // right, between the text and the rank, at 1440 and at 390 (an L of three, as one hit in, cannot
    // clear the text at 390 without the wall's edge running down the card's side).
    case 'gridshot':
      return { targets: stillPlay(stillRun('gridshot'), STILL_HITS.gridshot), aim: { yaw: -2.1, pitch: 0.5 }, fov: 20 };
    // The drill's two places at once: the centre target, low on the right under the rank, and its
    // fourth outer target, a flick up and to the left. No closer: under fov 22 the back wall's left
    // edge runs down the card's left side at 390.
    case 'flicks':
      return { targets: [...stillPlay(stillRun('flicks'), 0), ...stillPlay(stillRun('flicks'), STILL_HITS.flicks)], aim: { yaw: 10.6, pitch: 5 }, fov: 22 };
    // Twenty-four hits in, three of the six small targets stand apart in the middle of the arena: close
    // on them, so they read as small against the wall's grid (the other three are out of frame).
    case 'precision': {
      const up = stillPlay(stillRun('precision'), STILL_HITS.precision);
      return { targets: [up[0], up[4], up[5]], aim: { yaw: -2.8, pitch: -5.1 }, fov: 14 };
    }
    // 1.2 s in, close on the target, low on the right, with a pillar behind it (and the next wall's
    // edge past the card's right side).
    case 'tracking': {
      const r = stillRun('tracking');
      r.advance(STILL_TRACKING_MS);
      return { targets: stillPlay(r, 0), aim: { yaw: 25.7, pitch: -1.2 }, fov: 14 };
    }
    // The field's first three targets, still, a triangle across the right of its 40 by 15
    // degree area, in the middle and the right of the card.
    case 'switchflick':
      return { targets: stillPlay(new Run({ ...stillRun('switchflick').cfg, seed: STILL_FLICK_SEED }), 0), aim: STRAFE_AIM.switchflick, fov: STRAFE_FOV };
    // The three lanes STILL_STRAFE_MS in: one target in each, stepping down across the middle and the
    // right of the card, below its figures; the middle one (in yaw) part drained by a hold.
    case 'switchtrack': {
      const r = stillRun('switchtrack');
      const at = STILL_STRAFE_MS;
      // the target that is the middle one in yaw at the still (a copy of the run, so no target is moved)
      const probe = stillRun('switchtrack');
      probe.advance(at);
      const middle = [...probe.targets()].sort((p, q) => yawOf(p) - yawOf(q))[1];
      r.advance(at - STILL_HELD_MS);
      const health = stillHold(r, middle.id, at - STILL_HELD_MS, at);
      return { targets: stillPlay(r, 0), aim: STRAFE_AIM.switchtrack, fov: TRACK_FOV, health };
    }
    // The whole first wave.
    case 'clusters':
      return { targets: stillPlay(stillRun('clusters'), STILL_HITS.clusters), aim: { yaw: 0.3, pitch: 3.2 }, fov: 28 };
    // The centre target and one flick target: the fifth, larger than the centre, just to its left; both
    // right of the card's figures.
    case 'finder':
      return { targets: [...stillPlay(finderBlock(), 0), ...stillPlay(finderBlock(), 9)], aim: { yaw: 6.7, pitch: 0.5 }, fov: 12 };
    // A preset of gridshot that is not the default: five live targets of radius 0.35, two hits in.
    // Square on the back wall and close enough that its outline is out of frame on both sides (at the
    // frame's edge it read as a stray border inside the card); aimed a little low, so the top row
    // clears the card's figures.
    case 'custom':
      return { targets: stillPlay(stillRun('gridshot', resolveParams('gridshot', { live: 5, radius: 0.35 })), 2), aim: { yaw: 0, pitch: 0.1 }, fov: 18 };
  }
}

export function isStillName(v: string): v is StillName {
  return (STILL_NAMES as readonly string[]).includes(v);
}

/** The looks the look check draws each still in (scripts/look.mts): the defaults, the outline on, flat shading. */
export const STILL_LOOKS = ['default', 'outlined', 'flat'] as const;
export type StillLook = (typeof STILL_LOOKS)[number];

export function isStillLook(v: unknown): v is StillLook {
  return typeof v === 'string' && (STILL_LOOKS as readonly string[]).includes(v);
}

/**
 * What a home card's still and clip draw with: flat targets in a pure red marker over an arena of
 * pure greys, so the home page can recolour the marker to the card's colour in any theme (the theme's
 * accent, or the tools' plain colour; home/TintFilters.tsx) and leave the greys as they are (or
 * inverted, in a light theme).
 */
export const CARD_MARKER = '#ff0000';
export function cardDisplay(): DisplaySettings {
  const d = structuredClone(DEFAULT_DISPLAY);
  d.target.shading = 'flat';
  d.target.colour = CARD_MARKER;
  d.map = { ...d.map, theme: 'dark', walls: '#1a1a1a', floor: '#232323', grid: '#383838', accent: '#4a4a4a' };
  return d;
}

/**
 * The settings crosshair tab's map tile (CrosshairPreviews.tsx): the gridshot scene in the game's own look,
 * not the cards' marker art, so it shows the map a player aims at. scripts/stills.mts writes it beside the
 * cards' stills as `<file>.webp`, from /dev/still/<scene>?look=<look>.
 */
export const MAP_STILL = { file: 'map', scene: 'gridshot', look: 'default' } as const satisfies { file: string; scene: StillName; look: StillLook };

/** The display a look draws with: the defaults, changed in the one setting the look names. */
export function lookDisplay(look: StillLook): DisplaySettings {
  const d = structuredClone(DEFAULT_DISPLAY);
  if (look === 'outlined') d.target.outline.on = true;
  if (look === 'flat') d.target.shading = 'flat';
  return d;
}

/**
 * Stills for the look check only (scripts/look.mts), over one of the scenes above: a hit ring on each
 * of the scene's first three targets, frozen `ringAge` ms into its 120 ms life (the page gives the arena
 * a fixed clock, so the age never comes from the real one), and/or another map theme.
 * Each is a file `<name>.png` and `<name>-full.png`, in `?extra=<name>` on /dev/still/<scene>.
 */
export interface ExtraStill {
  name: string;
  scene: StillName;
  look: StillLook;
  theme?: MapTheme;
  ringAge?: number;
}

export const EXTRA_STILLS: readonly ExtraStill[] = [
  { name: 'ring-early', scene: 'clusters', look: 'default', ringAge: 20 },
  { name: 'ring-late', scene: 'clusters', look: 'default', ringAge: 80 },
  { name: 'ring-flat-early', scene: 'clusters', look: 'flat', ringAge: 20 },
  { name: 'ring-flat-late', scene: 'clusters', look: 'flat', ringAge: 80 },
  { name: 'ring-outlined', scene: 'clusters', look: 'outlined', ringAge: 60 },
  { name: 'white-room', scene: 'clusters', look: 'default', theme: 'white room' },
  { name: 'white-room-ring', scene: 'clusters', look: 'default', theme: 'white room', ringAge: 60 },
];

export function extraStill(name: string | null): ExtraStill | undefined {
  return EXTRA_STILLS.find((e) => e.name === name);
}

/** The display an extra still draws with: its look, on its map theme. */
export function extraDisplay(e: ExtraStill): DisplaySettings {
  const d = lookDisplay(e.look);
  if (e.theme) d.map.theme = e.theme;
  return d;
}
