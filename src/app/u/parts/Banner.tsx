import type { CSSProperties, ReactElement } from 'react';
import { BANNERS, type ArtBannerId } from '../../../account/banners';
import { mulberry32, type DrillId } from '../../../sim';
import { theme } from '../../../theme';

// The profile banners drawn in code: one SVG each, in the One Dark colours of src/theme.ts, no image
// files and no text. Each is drawn on a 1200 x 240 box and shown sliced to fill its strip (centred),
// so the middle holds what matters and the sides may be cut on a phone. The bottom fades towards the
// card's colour (bg2), where the avatar overlaps it. The profile's head and the share card
// (opengraph-image.tsx) both show them from bannerSrc. Pure: the same id draws the same picture.

export const BANNER_W = 1200;
export const BANNER_H = 240;

const DRILL_COLOR: Record<DrillId, string> = { gridshot: theme.green, flicks: theme.blue, precision: theme.yellow, tracking: theme.purple, clusters: theme.cyan };

const f = (n: number) => String(Math.round(n * 10) / 10);

/** A vertical gradient as a full-size rect: `stops` as [offset 0..1, colour, opacity]. */
function wash(id: string, stops: readonly (readonly [number, string, number])[]): string {
  const s = stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('');
  return `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${s}</linearGradient><rect width="${BANNER_W}" height="${BANNER_H}" fill="url(#${id})"/>`;
}

/** A soft round glow of `color` at (cx, cy). */
function glow(id: string, cx: number, cy: number, r: number, color: string, opacity: number): string {
  return (
    `<radialGradient id="${id}" cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0" stop-color="${color}" stop-opacity="${opacity}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>` +
    `<rect width="${BANNER_W}" height="${BANNER_H}" fill="url(#${id})"/>`
  );
}

/** A tint of `color` from the top, over the card's dark. */
function base(color: string, tint = 0.1): string {
  return wash('b', [
    [0, color, tint],
    [1, color, 0],
  ]);
}

/** Every banner's foot, faded towards the card's colour. */
const FOOT = wash('ft', [
  [0.6, theme.bg2, 0],
  [1, theme.bg2, 0.92],
]);

/** Gridshot: a floor of lines running to the horizon, and three lit targets. */
function grid(c = theme.green): string {
  const hy = 118;
  const lines: string[] = [];
  // From a vanishing point above the horizon, so the floor runs away rather than peaking.
  for (let i = -24; i <= 24; i++) lines.push(`<line x1="${f(600 + i * 26)}" y1="${hy}" x2="${f(600 + i * 150)}" y2="${BANNER_H}"/>`);
  for (let k = 0; k <= 7; k++) {
    const y = hy + (BANNER_H - hy) * (k / 7) ** 1.9;
    lines.push(`<line x1="0" y1="${f(y)}" x2="${BANNER_W}" y2="${f(y)}"/>`);
  }
  const targets = [
    [452, 62, 21],
    [640, 36, 15],
    [776, 84, 26],
  ]
    .map(([x, y, r], i) => target(`gt${i}`, x, y, r, c))
    .join('');
  return (
    base(c) +
    glow('gh', 600, hy, 560, c, 0.24) +
    wash('gf', [
      [0, c, 0],
      [0.49, c, 0],
      [0.5, theme.bg2, 0.55],
      [1, theme.bg2, 0.55],
    ]) +
    `<g stroke="${c}" stroke-opacity="0.4" stroke-width="1.2">${lines.join('')}</g>` +
    `<line x1="0" y1="${hy}" x2="${BANNER_W}" y2="${hy}" stroke="${c}" stroke-opacity="0.8" stroke-width="1.5"/>` +
    targets
  );
}

/** A lit sphere target with a faint ring. */
function target(id: string, x: number, y: number, r: number, c: string): string {
  return (
    `<radialGradient id="${id}" cx="0.35" cy="0.35" r="0.75"><stop offset="0" stop-color="${theme.hi}"/><stop offset="0.35" stop-color="${c}"/><stop offset="1" stop-color="${c}" stop-opacity="0.55"/></radialGradient>` +
    `<circle cx="${x}" cy="${y}" r="${f(r * 2.2)}" fill="${c}" fill-opacity="0.08"/>` +
    `<circle cx="${x}" cy="${y}" r="${f(r * 1.55)}" fill="none" stroke="${c}" stroke-opacity="0.35" stroke-width="1.5"/>` +
    `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#${id})"/>`
  );
}

/** Flicks: fast streaks from the lower left, each ending on a struck target. */
function flick(c = theme.blue): string {
  const r = mulberry32(11);
  const streaks: string[] = [];
  for (let i = 0; i < 26; i++) {
    const x2 = 80 + r() * 1080;
    const y2 = 20 + r() * 170;
    const len = 120 + r() * 260;
    const x1 = x2 - len;
    const y1 = y2 + len * 0.32;
    const w = 1 + r() * 2.2;
    streaks.push(`<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="url(#fs)" stroke-width="${f(w)}" stroke-linecap="round" opacity="${f(0.35 + r() * 0.65)}"/>`);
    if (i % 5 === 0) streaks.push(`<circle cx="${f(x2)}" cy="${f(y2)}" r="${f(4 + w)}" fill="${theme.hi}"/><circle cx="${f(x2)}" cy="${f(y2)}" r="${f(12 + w * 3)}" fill="none" stroke="${c}" stroke-opacity="0.6" stroke-width="1.5"/>`);
  }
  return (
    base(c) +
    glow('fg', 760, 60, 560, c, 0.2) +
    `<linearGradient id="fs" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="${c}" stop-opacity="0"/><stop offset="1" stop-color="${c}"/></linearGradient>` +
    streaks.join('')
  );
}

/** Precision: a scope's rings and ticks over the whole strip, a small target in the middle. */
function scope(c = theme.yellow): string {
  const cx = 600;
  const cy = 112;
  const rings = [36, 84, 150, 240, 360]
    .map((rad, i) => `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="none" stroke="${c}" stroke-opacity="${f(0.55 - i * 0.09)}" stroke-width="${i === 1 ? 2 : 1.2}"/>`)
    .join('');
  const ticks: string[] = [];
  for (let x = -560; x <= 560; x += 20) {
    if (Math.abs(x) < 40) continue;
    const big = x % 100 === 0;
    ticks.push(`<line x1="${cx + x}" y1="${cy - (big ? 9 : 4)}" x2="${cx + x}" y2="${cy + (big ? 9 : 4)}"/>`);
  }
  for (let y = -100; y <= 120; y += 20) {
    if (Math.abs(y) < 40) continue;
    ticks.push(`<line x1="${cx - (y % 100 === 0 ? 9 : 4)}" y1="${cy + y}" x2="${cx + (y % 100 === 0 ? 9 : 4)}" y2="${cy + y}"/>`);
  }
  return (
    base(c, 0.06) +
    glow('sg', cx, cy, 320, c, 0.18) +
    rings +
    `<g stroke="${c}" stroke-opacity="0.5" stroke-width="1.2"><line x1="0" y1="${cy}" x2="${cx - 40}" y2="${cy}"/><line x1="${cx + 40}" y1="${cy}" x2="${BANNER_W}" y2="${cy}"/>` +
    `<line x1="${cx}" y1="0" x2="${cx}" y2="${cy - 40}"/><line x1="${cx}" y1="${cy + 40}" x2="${cx}" y2="${BANNER_H}"/>${ticks.join('')}</g>` +
    `<circle cx="${cx}" cy="${cy}" r="9" fill="${c}"/><circle cx="${cx}" cy="${cy}" r="3.5" fill="${theme.hi}"/>`
  );
}

/** Tracking: smooth paths sweeping across, one bright with its target riding it. */
function trace(c = theme.purple): string {
  const r = mulberry32(23);
  const paths: string[] = [];
  let lead = '';
  for (let i = 0; i < 9; i++) {
    const amp = 18 + r() * 46;
    const freq = 1.2 + r() * 1.6;
    const phase = r() * Math.PI * 2;
    const y0 = 40 + i * 19;
    const pts: string[] = [];
    for (let x = -20; x <= BANNER_W + 20; x += 20) {
      const y = y0 + amp * Math.sin((x / BANNER_W) * Math.PI * 2 * freq + phase) + 10 * Math.sin((x / BANNER_W) * Math.PI * 9 + phase * 2);
      pts.push(`${f(x)},${f(y)}`);
    }
    const color = i % 3 === 2 ? theme.blue : c;
    const main = i === 4;
    paths.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="${main ? 3 : 1.4}" stroke-opacity="${main ? 0.95 : f(0.18 + r() * 0.3)}" stroke-linejoin="round"/>`);
    if (main) {
      const [x, y] = pts[38].split(',');
      lead = `<circle cx="${x}" cy="${y}" r="30" fill="${c}" fill-opacity="0.12"/><circle cx="${x}" cy="${y}" r="13" fill="${c}"/><circle cx="${x}" cy="${y}" r="5" fill="${theme.hi}"/>`;
    }
  }
  return base(c) + glow('tg', 760, 120, 520, c, 0.2) + paths.join('') + lead;
}

/** Clusters: knots of targets scattered over the strip. */
function swarm(c = theme.cyan): string {
  const r = mulberry32(37);
  const dots: string[] = [];
  for (let k = 0; k < 11; k++) {
    const cx = 40 + (k / 10) * 1120 + (r() - 0.5) * 60;
    const cy = 50 + r() * 120;
    const n = 4 + Math.floor(r() * 5);
    const big = k === 5 || k === 3 || k === 8;
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const d = 6 + r() * (big ? 46 : 34);
      const rad = (big ? 7 : 4) + r() * (big ? 9 : 6);
      const x = cx + Math.cos(a) * d;
      const y = cy + Math.sin(a) * d * 0.8;
      dots.push(
        r() < 0.25
          ? `<circle cx="${f(x)}" cy="${f(y)}" r="${f(rad)}" fill="none" stroke="${c}" stroke-opacity="0.6" stroke-width="1.5"/>`
          : `<circle cx="${f(x)}" cy="${f(y)}" r="${f(rad)}" fill="${big && i === 0 ? theme.hi : c}" fill-opacity="${f(big ? 0.85 : 0.3 + r() * 0.4)}"/>`,
      );
    }
  }
  return base(c) + glow('wg', 600, 110, 480, c, 0.18) + dots.join('');
}

/** A sun going down behind a grid floor. */
function dusk(): string {
  const hy = 150;
  const slits = [0, 1, 2, 3, 4]
    .map((i) => `<rect x="440" y="${f(hy - 50 + i * 11 + i * i * 0.6)}" width="320" height="${f(2 + i * 1.3)}" fill="${theme.bg2}"/>`)
    .join('');
  const floor: string[] = [];
  for (let i = -14; i <= 14; i++) floor.push(`<line x1="${600 + i * 12}" y1="${hy}" x2="${f(600 + i * 120)}" y2="${BANNER_H}"/>`);
  for (let k = 1; k <= 5; k++) {
    const y = hy + (BANNER_H - hy) * (k / 5) ** 1.7;
    floor.push(`<line x1="0" y1="${f(y)}" x2="${BANNER_W}" y2="${f(y)}"/>`);
  }
  return (
    wash('dk', [
      [0, theme.bg2, 1],
      [0.35, theme.purple, 0.22],
      [0.62, theme.orange, 0.32],
      [0.63, theme.bg2, 1],
      [1, theme.bg2, 1],
    ]) +
    `<linearGradient id="sun" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${theme.yellow}"/><stop offset="1" stop-color="${theme.red}"/></linearGradient>` +
    `<clipPath id="hz"><rect width="${BANNER_W}" height="${hy}"/></clipPath><clipPath id="sc"><circle cx="600" cy="${hy + 6}" r="112"/></clipPath>` +
    glow('dg', 600, hy, 420, theme.orange, 0.34) +
    `<g clip-path="url(#hz)"><circle cx="600" cy="${hy + 6}" r="112" fill="url(#sun)"/><g clip-path="url(#sc)">${slits}</g></g>` +
    `<line x1="0" y1="${hy}" x2="${BANNER_W}" y2="${hy}" stroke="${theme.orange}" stroke-opacity="0.8" stroke-width="1.5"/>` +
    `<g stroke="${theme.purple}" stroke-opacity="0.45" stroke-width="1.2">${floor.join('')}</g>`
  );
}

/** Contour lines around two peaks, one ring picked out. */
function contour(): string {
  const r = mulberry32(53);
  const peaks = [
    [380, 150, 5],
    [860, 80, 6],
  ] as const;
  const rings: string[] = [];
  for (const [cx, cy, n] of peaks) {
    const w = [r() * 6, r() * 6, r() * 6];
    for (let k = 1; k <= n; k++) {
      const rad = k * 34;
      const pts: string[] = [];
      for (let a = 0; a < 64; a++) {
        const t = (a / 64) * Math.PI * 2;
        const wob = 1 + 0.16 * Math.sin(3 * t + w[0]) + 0.1 * Math.sin(5 * t + w[1] + k * 0.3) + 0.06 * Math.sin(2 * t + w[2]);
        pts.push(`${f(cx + Math.cos(t) * rad * 1.5 * wob)},${f(cy + Math.sin(t) * rad * wob)}`);
      }
      const hot = k === 2;
      rings.push(`<polygon points="${pts.join(' ')}" fill="none" stroke="${hot ? theme.cyan : theme.fg}" stroke-opacity="${hot ? 0.7 : f(0.32 - k * 0.025)}" stroke-width="${hot ? 1.8 : 1.2}"/>`);
    }
  }
  return wash('cb', [[0, theme.blue, 0.1], [1, theme.blue, 0]]) + glow('cg', 860, 80, 300, theme.cyan, 0.12) + rings.join('');
}

/** A pulse line across a monitor's grid. */
function pulse(c = theme.red): string {
  const g: string[] = [];
  for (let x = 0; x <= BANNER_W; x += 40) g.push(`<line x1="${x}" y1="0" x2="${x}" y2="${BANNER_H}"/>`);
  for (let y = 0; y <= BANNER_H; y += 40) g.push(`<line x1="0" y1="${y}" x2="${BANNER_W}" y2="${y}"/>`);
  const beat = (x: number) => `L${x},120 L${x + 14},112 L${x + 24},120 L${x + 34},120 L${x + 42},136 L${x + 54},34 L${x + 66},176 L${x + 76},110 L${x + 86},120 L${x + 104},120 L${x + 118},104 L${x + 136},120`;
  let d = 'M0,120';
  for (let x = 60; x < BANNER_W; x += 280) d += ` ${beat(x)} L${x + 280},120`;
  return (
    base(c, 0.06) +
    `<g stroke="${theme.line}" stroke-opacity="0.7" stroke-width="1">${g.join('')}</g>` +
    glow('pg', 600, 120, 520, c, 0.16) +
    `<path d="${d}" fill="none" stroke="${c}" stroke-opacity="0.25" stroke-width="9" stroke-linejoin="round"/>` +
    `<path d="${d}" fill="none" stroke="${c}" stroke-width="2.5" stroke-linejoin="round"/>` +
    `<circle cx="1180" cy="120" r="5" fill="${theme.hi}"/>`
  );
}

/** The activity grid's cells in its four blues, densest in the middle. */
function mosaic(): string {
  const r = mulberry32(71);
  // The heatmap's levels (pf-l1..pf-l4): blue over bg3 at 28, 50, 75 and 100 %.
  const levels = [0.28, 0.5, 0.75, 1];
  const cells: string[] = [];
  const s = 20;
  const gap = 5;
  for (let col = 0; col * (s + gap) < BANNER_W; col++) {
    for (let row = 0; row * (s + gap) < BANNER_H; row++) {
      const x = col * (s + gap) + 3;
      const y = row * (s + gap) + 5;
      const mid = Math.max(0, 1 - Math.abs(x + s / 2 - 600) / 620);
      const v = r() * (0.25 + mid * 1.05);
      const level = v < 0.4 ? -1 : v < 0.62 ? 0 : v < 0.8 ? 1 : v < 0.95 ? 2 : 3;
      cells.push(`<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="3" fill="${theme.bg3}"/>`);
      if (level >= 0) cells.push(`<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="3" fill="${theme.blue}" fill-opacity="${levels[level]}"/>`);
    }
  }
  return `<rect width="${BANNER_W}" height="${BANNER_H}" fill="${theme.bg2}"/>` + cells.join('') + glow('mg', 600, 100, 520, theme.blue, 0.12);
}

/** Curtains of light over a starry sky: rays rising from a bright lower edge. */
function aurora(): string {
  const r = mulberry32(89);
  const stars: string[] = [];
  for (let i = 0; i < 80; i++) {
    stars.push(`<circle cx="${f(r() * BANNER_W)}" cy="${f(r() * 200)}" r="${f(0.5 + r() * r() * 1.6)}" fill="${theme.hi}" fill-opacity="${f(0.2 + r() * 0.5)}"/>`);
  }
  const curtains = (
    [
      [theme.purple, 70, 3.7, 1.1, 0.35, 60],
      [theme.cyan, 112, 1.9, 1.6, 0.55, 80],
      [theme.green, 140, 0.0, 1.3, 0.8, 110],
    ] as const
  )
    .map(([c, y0, phase, freq, a, h], i) => {
      const edge: [number, number][] = [];
      const top: [number, number][] = [];
      const streaks: string[] = [];
      for (let x = -10; x <= BANNER_W + 10; x += 6) {
        const y = y0 + 30 * Math.sin((x / BANNER_W) * Math.PI * 2 * freq + phase) + 10 * Math.sin((x / BANNER_W) * Math.PI * 7 + phase * 3);
        const len = h * (0.6 + 0.4 * Math.sin(x * 0.011 + phase * 2) * Math.cos(x * 0.004 + i));
        edge.push([x, y]);
        top.push([x, y - len]);
        if (x % 18 === 8) streaks.push(`<line x1="${x}" y1="${f(y)}" x2="${x}" y2="${f(y - len * (0.7 + 0.3 * Math.sin(x * 0.3)))}"/>`);
      }
      const pts = (ps: [number, number][]) => ps.map(([x, y]) => `${x},${f(y)}`).join(' ');
      return (
        `<linearGradient id="au${i}" gradientUnits="userSpaceOnUse" x1="0" y1="${y0 + 40}" x2="0" y2="${y0 - h - 30}"><stop offset="0" stop-color="${c}" stop-opacity="${a}"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient>` +
        `<polygon points="${pts(edge)} ${pts([...top].reverse())}" fill="url(#au${i})" fill-opacity="0.55"/>` +
        `<g stroke="url(#au${i})" stroke-width="1.5" stroke-opacity="0.6">${streaks.join('')}</g>` +
        `<polyline points="${pts(edge)}" fill="none" stroke="${c}" stroke-opacity="${f(a * 0.9)}" stroke-width="2"/>`
      );
    })
    .join('');
  return wash('ab', [[0, theme.blue, 0.06], [1, theme.blue, 0]]) + stars.join('') + curtains;
}

/** Light rays fanning up from (cx, cy), fading with distance. */
function rays(id: string, cx: number, cy: number, n: number, color: string, opacity: number): string {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const a0 = Math.PI + (i / n) * Math.PI;
    const a1 = a0 + (Math.PI / n) * 0.42;
    const R = 900;
    out.push(`${cx},${cy} ${f(cx + Math.cos(a0) * R)},${f(cy + Math.sin(a0) * R)} ${f(cx + Math.cos(a1) * R)},${f(cy + Math.sin(a1) * R)}`);
  }
  return (
    `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="640" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${color}" stop-opacity="${opacity}"/>` +
    `<stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>` +
    `<g fill="url(#${id})">${out.map((p) => `<polygon points="${p}"/>`).join('')}</g>`
  );
}

/** Confetti over the middle. */
function confetti(seed: number, colors: readonly string[]): string {
  const r = mulberry32(seed);
  const out: string[] = [];
  for (let i = 0; i < 46; i++) {
    const x = 160 + r() * 880;
    const y = 10 + r() * 170;
    const w = 3 + r() * 6;
    out.push(`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(w * 0.45)}" fill="${colors[i % colors.length]}" fill-opacity="${f(0.45 + r() * 0.55)}" transform="rotate(${f(r() * 180)} ${f(x)} ${f(y)})"/>`);
  }
  return out.join('');
}

/** Gold, silver and bronze steps under a burst of light. */
function podium(): string {
  const steps = [
    [478, 136, theme.hi],
    [558, 100, theme.yellow],
    [642, 156, theme.orange],
  ] as const;
  const blocks = steps
    .map(
      ([x, top, c], i) =>
        `<linearGradient id="ps${i}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${c}"/><stop offset="1" stop-color="${c}" stop-opacity="0.72"/></linearGradient>` +
        `<rect x="${x}" y="${top}" width="${i === 1 ? 84 : 80}" height="${BANNER_H - top}" fill="url(#ps${i})"/>` +
        `<rect x="${x}" y="${top}" width="${i === 1 ? 84 : 80}" height="4" fill="${theme.hi}" fill-opacity="0.7"/>`,
    )
    .join('');
  return (
    base(theme.yellow, 0.08) +
    glow('pd', 600, 96, 500, theme.yellow, 0.34) +
    rays('pr', 600, 96, 22, theme.yellow, 0.16) +
    confetti(97, [theme.yellow, theme.hi, theme.orange]) +
    blocks +
    star(600, 64, 17, theme.yellow)
  );
}

/** A five-pointed star. */
function star(cx: number, cy: number, R: number, color: string): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? R : R * 0.45;
    pts.push(`${f(cx + Math.cos(a) * rad)},${f(cy + Math.sin(a) * rad)}`);
  }
  return `<polygon points="${pts.join(' ')}" fill="${color}"/>`;
}

/** A ring of ten stars round a lit centre, in blue. */
function top10(): string {
  const cx = 600;
  const cy = 100;
  const stars: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    stars.push(star(cx + Math.cos(a) * 74, cy + Math.sin(a) * 74, 9.5, theme.blue));
  }
  return (
    base(theme.blue, 0.08) +
    glow('tt', cx, cy, 420, theme.blue, 0.34) +
    rays('tr', cx, cy, 24, theme.cyan, 0.13) +
    `<circle cx="${cx}" cy="${cy}" r="100" fill="none" stroke="${theme.blue}" stroke-opacity="0.35" stroke-width="1.5"/>` +
    `<circle cx="${cx}" cy="${cy}" r="44" fill="${theme.blue}" fill-opacity="0.16"/>` +
    stars.join('') +
    star(cx, cy + 3, 30, theme.hi)
  );
}

const MOTIF: Record<DrillId, () => string> = { gridshot: grid, flicks: flick, precision: scope, tracking: trace, clusters: swarm };

/** #1 of a drill: the drill's own picture, dimmed under a crown and a burst in the drill's colour. */
function first(drill: DrillId): string {
  const c = DRILL_COLOR[drill];
  const crown = 'M538,152 L524,80 L564,110 L600,56 L636,110 L676,80 L662,152 Z';
  return (
    `<g opacity="0.4">${MOTIF[drill]()}</g>` +
    glow('fc', 600, 112, 360, c, 0.42) +
    rays('fr', 600, 116, 24, c, 0.13) +
    `<linearGradient id="cr" x1="0" y1="0" x2="0" y2="1"><stop offset="0.3" stop-color="${theme.yellow}"/><stop offset="1" stop-color="${theme.orange}"/></linearGradient>` +
    `<path d="${crown}" fill="url(#cr)"/>` +
    `<path d="M600,56 L636,110 L662,152 L600,152 Z" fill="${theme.bg2}" fill-opacity="0.14"/>` +
    `<rect x="536" y="158" width="128" height="13" rx="2" fill="url(#cr)"/>` +
    [524, 600, 676].map((x, i) => `<circle cx="${x}" cy="${[80, 56, 80][i]}" r="7" fill="${theme.hi}"/>`).join('') +
    `<circle cx="600" cy="128" r="11" fill="${theme.bg2}"/><circle cx="600" cy="128" r="8" fill="${c}"/>`
  );
}

function art(id: ArtBannerId): string {
  switch (id) {
    case 'grid':
      return grid();
    case 'flick':
      return flick();
    case 'scope':
      return scope();
    case 'trace':
      return trace();
    case 'swarm':
      return swarm();
    case 'dusk':
      return dusk();
    case 'contour':
      return contour();
    case 'pulse':
      return pulse();
    case 'mosaic':
      return mosaic();
    case 'aurora':
      return aurora();
    case 'podium':
      return podium();
    case 'top10':
      return top10();
    case 'first-gridshot':
      return first('gridshot');
    case 'first-flicks':
      return first('flicks');
    case 'first-precision':
      return first('precision');
    case 'first-tracking':
      return first('tracking');
    case 'first-clusters':
      return first('clusters');
    default: {
      // A banner added to BANNERS without a drawing fails to compile here.
      const missing: never = id;
      throw new Error(`no drawing for ${String(missing)}`);
    }
  }
}

/** The banner's SVG document. */
export function bannerSvg(id: ArtBannerId): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${BANNER_W} ${BANNER_H}" width="${BANNER_W}" height="${BANNER_H}" preserveAspectRatio="xMidYMid slice">` +
    `<rect width="${BANNER_W}" height="${BANNER_H}" fill="${theme.bg2}"/>${art(id)}${FOOT}</svg>`
  );
}

const SRC = new Map<ArtBannerId, string>();

/** The banner as a data URI (base64, so next/og reads it as it is). */
export function bannerSrc(id: ArtBannerId): string {
  let src = SRC.get(id);
  if (src === undefined) {
    src = `data:image/svg+xml;base64,${btoa(bannerSvg(id))}`;
    SRC.set(id, src);
  }
  return src;
}

/** Every drawn banner's id, in BANNERS' order. */
export const ART_IDS: readonly ArtBannerId[] = BANNERS.map((b) => b.id);

/** The banner as a decorative strip: `className` sizes it. */
export function Banner({ id, className, style }: { id: ArtBannerId; className: string; style?: CSSProperties }): ReactElement {
  return <div className={className} aria-hidden="true" data-banner={id} style={{ ...style, backgroundImage: `url("${bannerSrc(id)}")` }} />;
}
