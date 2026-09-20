// cm/360 <-> in-game sensitivity conversions.
//
// Every game exposes a "degrees turned per raw mouse count" constant at
// sensitivity = 1 (its yaw constant). Given that, DPI, and a target cm/360,
// the in-game sens value that reproduces it falls out algebraically.
//
// These yaw constants are the commonly-cited values used by public
// sens-conversion calculators. They have not been independently verified
// against each game's source or documentation — that sourcing is an open
// question (see spec). Treat this table as a starting point, not ground
// truth, and confirm before shipping it as authoritative.

export interface GameProfile {
  id: string;
  label: string;
  /** degrees turned per raw mouse count, at in-game sensitivity = 1 */
  yawConstantDegPerCount: number;
}

export const GAME_PROFILES: GameProfile[] = [
  { id: "valorant", label: "Valorant", yawConstantDegPerCount: 0.07 },
  { id: "cs2", label: "CS2", yawConstantDegPerCount: 0.022 },
  { id: "apex", label: "Apex Legends", yawConstantDegPerCount: 0.022 },
  { id: "overwatch", label: "Overwatch 2", yawConstantDegPerCount: 0.0066 },
  { id: "fortnite", label: "Fortnite", yawConstantDegPerCount: 0.05555 },
];

const CM_PER_INCH = 2.54;

/** How many raw mouse counts correspond to one full 360 turn. */
export function countsPer360(cm360: number, dpi: number): number {
  const inches360 = cm360 / CM_PER_INCH;
  return inches360 * dpi;
}

/** In-game sensitivity value that reproduces a given cm/360 at a given DPI. */
export function cm360ToGameSens(cm360: number, dpi: number, profile: GameProfile): number {
  const counts360 = countsPer360(cm360, dpi);
  const degPerCountNeeded = 360 / counts360;
  return degPerCountNeeded / profile.yawConstantDegPerCount;
}

export function gameSensToCm360(sens: number, dpi: number, profile: GameProfile): number {
  const degPerCount = sens * profile.yawConstantDegPerCount;
  const counts360 = 360 / degPerCount;
  return (counts360 / dpi) * CM_PER_INCH;
}

export interface ConversionRow {
  game: string;
  sens: number;
}

export function buildConversionTable(cm360: number, dpi: number): ConversionRow[] {
  return GAME_PROFILES.map((p) => ({
    game: p.label,
    sens: cm360ToGameSens(cm360, dpi, p),
  }));
}

/** Degrees of rotation produced by one raw device count, for a given sens setting. */
export function degPerCount(cm360: number, dpi: number): number {
  return 360 / countsPer360(cm360, dpi);
}
