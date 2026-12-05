import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import type { ReactElement } from 'react';
import { COUNTRY_CODES } from '../../../account/countries';
import { normaliseHandle } from '../../../account/handle';
import { loadOgData } from '../../../server/og';
import { DRILL_IDS, type DrillId } from '../../../sim';
import { theme } from '../../../theme';
import { ogModel, type OgModel } from '../og';
import { BANNER_H, bannerSrc } from '../parts/Banner';

// The share card of /u/<handle>: the handle and flag, cm/360 and the best-ranked boards, in the
// app's One Dark colours and next/og's built-in font; across its top the profile's banner when it
// shows one (profile_page's answer: built-in or held unlockable; a custom upload is never drawn here). A handle that is no shown player (malformed,
// unknown, banned) gets the `aimVer` wordmark alone, never the text asked for.

export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const alt = 'aimVer';
// Its twin twitter-image.tsx re-exports this file and repeats its route segment config: keep both in step.

// Drawn on every request the CDN passes on; nothing is kept on the server, so junk handles leave no
// entries behind. The CDN keeps a player's card ten minutes (a rename or a new best reaches a fresh
// unfurl within that, and a widely posted link is drawn at most once per ten minutes, not once per
// crawler; the unfurlers keep their own copy for days anyway) and the wordmark a day. A failed read
// throws: the error response is never cached, so a failure is never served as "not found".
export const dynamic = 'force-dynamic';

const CARD_CACHE = 'public, max-age=0, s-maxage=600, stale-while-revalidate=86400';
const WORDMARK_CACHE = 'public, max-age=0, s-maxage=86400, stale-while-revalidate=86400';

const PAD = 64;
/** The banner's strip: the drawing's middle 200 of its 240, so the handle below keeps clear of it. */
const OG_BANNER_H = 200;
const GAP = 20;
/** Four cells fill the row; fewer keep the same width. */
const CELL_W = (size.width - 2 * PAD - 3 * GAP) / 4;

/** The flag as a data URI, read from `public/flags` (pre-flight B3: from disk, never over HTTP); null if it cannot be read. */
async function flagSrc(code: string): Promise<string | null> {
  // Only a known code becomes a path: nothing else ever reaches the file system.
  if (!COUNTRY_CODES.includes(code)) return null;
  try {
    const svg = await readFile(join(process.cwd(), 'public', 'flags', `${code}.svg`), 'base64');
    return `data:image/svg+xml;base64,${svg}`;
  } catch {
    return null;
  }
}

function Frame({ children, banner = null }: { children: ReactElement | ReactElement[]; banner?: OgModel['banner'] }): ReactElement {
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: theme.bg, color: theme.fg, padding: PAD }}>
      {banner !== null && (
        // The banner at its drawn size across the top, its foot faded into the card's colour.
        <div style={{ position: 'absolute', top: 0, left: 0, width: size.width, height: OG_BANNER_H, display: 'flex', overflow: 'hidden' }}>
          <img src={bannerSrc(banner)} alt="" width={size.width} height={BANNER_H} style={{ marginTop: (OG_BANNER_H - BANNER_H) / 2 }} />
          <div style={{ position: 'absolute', left: 0, bottom: 0, width: size.width, height: OG_BANNER_H / 2, display: 'flex', backgroundImage: `linear-gradient(to bottom, rgba(40, 44, 52, 0), ${theme.bg})` }} />
        </div>
      )}
      {children}
    </div>
  );
}

function Wordmark(): ReactElement {
  return (
    <Frame>
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: theme.blue, fontSize: 160, letterSpacing: -6 }}>aimVer</div>
    </Frame>
  );
}

/** Rough advance widths of the built-in font, in em, so the longest handle still fits its line. */
function textEm(s: string): number {
  let em = 0;
  for (const c of s) em += /[mw]/.test(c) ? 0.86 : /[ijlft]/.test(c) ? 0.3 : c === 'r' ? 0.38 : 0.58;
  return em;
}

const DRILL_COLOR: Record<DrillId, string> = { gridshot: theme.green, flicks: theme.blue, precision: theme.yellow, tracking: theme.purple, clusters: theme.cyan };
/** The podium's colours, as on the boards: gold, silver, bronze; any other rank plain. */
/** The card's labels: One Dark Pro's comment grey, as the site's --dim (theme.dim, the game's, stays as it is). */
const LABEL = '#7f848e';
const PODIUM = [theme.yellow, '#c8ccd4', theme.orange];

/** A cell's drill colour, from its label (`gridshot 30 s`). */
function drillColor(label: string): string {
  const d = DRILL_IDS.find((x) => label.startsWith(`${x} `));
  return d === undefined ? theme.line : DRILL_COLOR[d];
}

/** `#2` in silver, `#12` plain. */
function rankColor(rank: string): string {
  return PODIUM[Number(rank.slice(1)) - 1] ?? theme.fg;
}

/** A figure's number and its unit (`4.82 bits/s`, `81.6%`), so the unit can be drawn smaller. */
function splitFigure(figure: string): [string, string] {
  const m = /^([\d.]+)\s*(.*)$/.exec(figure);
  return m ? [m[1], m[2]] : [figure, ''];
}

function Card({ m, flag }: { m: OgModel; flag: string | null }): ReactElement {
  const flagW = m.country === null ? 0 : 136;
  // Under a banner the handle sits lower and a little smaller, clear of the picture.
  const name = Math.min(m.banner === null ? 144 : 96, Math.floor((size.width - 2 * PAD - flagW) / textEm(m.handle)));
  return (
    <Frame banner={m.banner}>
      <div style={{ display: 'flex' }}>
        <div
          style={{
            display: 'flex',
            color: theme.blue,
            fontSize: 32,
            letterSpacing: -1,
            ...(m.banner === null ? {} : { padding: '2px 16px 6px', marginLeft: -16, marginTop: -8, borderRadius: 10, background: 'rgba(33, 37, 43, 0.82)' }),
          }}
        >
          aimVer
        </div>
      </div>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: m.banner === null ? 'center' : 'flex-end', paddingBottom: m.banner === null ? 0 : 28 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <div style={{ display: 'flex', color: theme.hi, fontSize: name, letterSpacing: -0.03 * name, lineHeight: 1.1 }}>{m.handle}</div>
          {m.country !== null &&
            (flag !== null ? (
              <img src={flag} alt={m.country} width={96} height={72} style={{ marginLeft: 40, borderRadius: 8 }} />
            ) : (
              <div style={{ display: 'flex', marginLeft: 40, padding: '4px 16px', border: `3px solid ${theme.line}`, borderRadius: 8, color: theme.fg, fontSize: 44 }}>{m.country}</div>
            ))}
        </div>
        {m.cm360 !== null && (
          <div style={{ display: 'flex', alignItems: 'baseline', marginTop: 8, fontSize: 44 }}>
            <span style={{ color: theme.orange }}>{m.cm360}</span>
            <span style={{ color: LABEL, marginLeft: 12, fontSize: 32 }}>cm/360</span>
          </div>
        )}
      </div>
      <div style={{ display: 'flex' }}>
        {m.cells.map((c, i) => {
          const [n, unit] = splitFigure(c.figure);
          return (
            <div
              key={c.label}
              style={{
                width: CELL_W,
                display: 'flex',
                flexDirection: 'column',
                marginLeft: i === 0 ? 0 : GAP,
                padding: '16px 22px 20px',
                background: theme.bg2,
                borderRadius: 14,
                borderTop: `5px solid ${drillColor(c.label)}`,
              }}
            >
              <span style={{ color: LABEL, fontSize: 22 }}>{c.label}</span>
              <div style={{ display: 'flex', alignItems: 'baseline', marginTop: 10 }}>
                <span style={{ color: theme.hi, fontSize: 54, letterSpacing: -2, lineHeight: 1 }}>{n}</span>
                {unit !== '' && <span style={{ color: LABEL, fontSize: 22, marginLeft: unit === '%' ? 2 : 8 }}>{unit}</span>}
              </div>
              <span style={{ color: rankColor(c.rank), fontSize: 34, marginTop: 8 }}>{c.rank}</span>
            </div>
          );
        })}
      </div>
    </Frame>
  );
}

export default async function Image({ params }: { params: Promise<{ handle: string }> }): Promise<ImageResponse> {
  // loadOgData answers only a well-formed lowercase handle; anything else is no player. A failed read
  // throws and is left to propagate (an uncached error response).
  const data = await loadOgData(normaliseHandle((await params).handle));
  if (data === null) return new ImageResponse(<Wordmark />, { ...size, headers: { 'cache-control': WORDMARK_CACHE } });
  const m = ogModel(data);
  const flag = m.country === null ? null : await flagSrc(m.country);
  return new ImageResponse(<Card m={m} flag={flag} />, { ...size, headers: { 'cache-control': CARD_CACHE } });
}
