import { activeMouse, type Settings } from '../../store';
import { GAMES, cm360FromSens, formatSens, getGame, sensFromCm360 } from '../../sens';

// The public sens converter: pure logic of the page, its share image and its links. The inputs are text
// (as typed or linked); a figure is shown only when every input is a plain number inside the ranges
// below, else `-`, so a bad or enormous input never prints `NaN`, `Infinity` or an exponent.

export interface ConvertInput {
  /** A GAMES id. */
  game: string;
  /** Text as typed or linked. */
  sens: string;
  dpi: string;
}

export const CONVERT_DEFAULT: ConvertInput = { game: 'valorant', sens: '0.4', dpi: '800' };

/** The ranges inside which a figure is shown: the floors keep every figure clear of exponent notation. */
export const SENS_MIN = 0.001;
export const SENS_MAX = 10_000;
export const DPI_MIN = 1;
export const DPI_MAX = 100_000;
/** A linked or typed value is at most this long. */
export const FIELD_MAX = 16;

export type Query = Record<string, string | string[] | undefined>;

export const DASH = '-';

/** A plain positive number (a comma may be the point), else null: no sign, exponent, hex or `Infinity`. */
export function positiveOf(text: string): number | null {
  const t = text.trim();
  if (!/^\d+([.,]\d+)?$|^[.,]\d+$/.test(t)) return null;
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
}

const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

function field(v: string | undefined): string {
  const t = (v ?? '').trim();
  return t.length > FIELD_MAX ? '' : t;
}

/** The input a link carries; null when it carries none of game, sens and dpi. */
export function inputFromQuery(q: Query): ConvertInput | null {
  const game = first(q.game);
  const sens = first(q.sens);
  const dpi = first(q.dpi);
  if (game === undefined && sens === undefined && dpi === undefined) return null;
  const id = (game ?? '').trim();
  return { game: getGame(id) ? id : CONVERT_DEFAULT.game, sens: field(sens), dpi: field(dpi) };
}

/** The player's own setup as the starting input; the defaults without settings. */
export function prefillOf(s: Settings | null): ConvertInput {
  if (s === null) return CONVERT_DEFAULT;
  const game = s.gameId !== null && getGame(s.gameId) ? s.gameId : CONVERT_DEFAULT.game;
  const dpi = activeMouse(s).dpi;
  let sens = '';
  try {
    const text = formatSens(sensFromCm360(getGame(game)!, s.cm360, dpi));
    sens = text.includes('e') ? '' : text;
  } catch {
    // not computable: left empty
  }
  return { game, sens, dpi: String(dpi) };
}

export function queryOf(i: ConvertInput): string {
  return new URLSearchParams([
    ['game', i.game],
    ['sens', i.sens],
    ['dpi', i.dpi],
  ]).toString();
}

export function convertHref(i: ConvertInput): string {
  return `/convert?${queryOf(i)}`;
}

export interface ConvertRow {
  id: string;
  name: string;
  sens: string;
  unit: '%' | '';
  /** The game's yaw is not verified to the two-source standard. */
  provisional: boolean;
  source: string;
  /** The row of the game the input is in. */
  from: boolean;
}

export interface ConvertView {
  cm360: string;
  in360: string;
  rows: ConvertRow[];
  /** The input game's yaw is provisional, so the cm/360 above rests on it. */
  sourceProvisional: boolean;
}

/** A shown figure: finite and never in exponent notation, else a dash. */
function shown(n: number, digits: number): string {
  if (!Number.isFinite(n)) return DASH;
  const text = n.toFixed(digits);
  return /e/i.test(text) ? DASH : text;
}

/** cm/360, in/360 and every game's sens for the input, in GAMES order; dashes for what cannot be shown. */
export function convertView(i: ConvertInput): ConvertView {
  const from = getGame(i.game) ?? GAMES[0];
  const sens = positiveOf(i.sens);
  const dpi = positiveOf(i.dpi);
  const ok = sens !== null && dpi !== null && sens >= SENS_MIN && sens <= SENS_MAX && dpi >= DPI_MIN && dpi <= DPI_MAX;
  const cm = ok ? cm360FromSens(from, sens, dpi) : NaN;
  const rows = GAMES.map((g): ConvertRow => {
    let text = DASH;
    if (ok && Number.isFinite(cm)) {
      text = formatSens(sensFromCm360(g, cm, dpi));
      if (/e/i.test(text)) text = DASH;
    }
    return {
      id: g.id,
      name: g.name,
      sens: text,
      unit: g.sensIsPercent ? '%' : '',
      provisional: g.provisional?.includes('yaw') ?? false,
      source: g.source,
      from: g.id === from.id,
    };
  });
  return {
    cm360: shown(cm, 1),
    in360: shown(cm / 2.54, 2),
    rows,
    sourceProvisional: from.provisional?.includes('yaw') ?? false,
  };
}

export const CONVERT_TITLE = 'Sens converter · aimVer';

export function convertDescription(): string {
  return `Mouse sensitivity converter: ${GAMES.map((g) => g.name).join(', ')} by cm/360`;
}

/** What the share image draws: the source game's setup and the other games' sens; null when nothing can be shown. */
export interface ConvertImageModel {
  game: string;
  sens: string;
  dpi: string;
  unit: '%' | '';
  cm360: string;
  /** The cm/360 rests on a provisional yaw. */
  cm360Provisional: boolean;
  others: { name: string; sens: string; unit: '%' | ''; provisional: boolean }[];
}

export function convertImageModel(i: ConvertInput): ConvertImageModel | null {
  const view = convertView(i);
  if (view.cm360 === DASH) return null;
  const from = view.rows.find((r) => r.from)!;
  return {
    game: from.name,
    sens: from.sens,
    dpi: String(positiveOf(i.dpi)),
    unit: from.unit,
    cm360: view.cm360,
    cm360Provisional: view.sourceProvisional,
    others: view.rows.filter((r) => !r.from).map((r) => ({ name: r.name, sens: r.sens, unit: r.unit, provisional: r.provisional })),
  };
}
