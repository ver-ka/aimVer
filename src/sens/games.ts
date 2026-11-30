export interface GameDef {
  id: string;
  name: string;
  /** Degrees turned per mouse count at in-game sens 1.0. */
  yaw: number;
  fov: {
    axis: 'horizontal' | 'vertical';
    refAspect: number;
    default: number;
    adjustable: boolean;
    min?: number;
    max?: number;
  };
  /** URL the yaw and fov values were verified against. The full list is in docs/sens-sources.md. */
  source: string;
}

// Every value here is backed by two sources in docs/sens-sources.md.
export const GAMES: readonly GameDef[] = [
  {
    id: 'valorant',
    name: 'Valorant',
    yaw: 0.07,
    fov: { axis: 'horizontal', refAspect: 16 / 9, default: 103, adjustable: false },
    source: 'https://csdb.gg/sensitivity-converter/valorant-to-cs2/',
  },
  {
    id: 'cs2',
    name: 'Counter-Strike 2',
    yaw: 0.022,
    fov: { axis: 'horizontal', refAspect: 4 / 3, default: 90, adjustable: false },
    source: 'https://totalcsgo.com/commands/myaw',
  },
  {
    id: 'siege',
    name: 'Rainbow Six Siege',
    // Slider value times 0.00572957795, with MouseSensitivityMultiplierUnit at its 0.02 default.
    yaw: 0.00572957795,
    fov: { axis: 'vertical', refAspect: 16 / 9, default: 60, adjustable: true, min: 60, max: 90 },
    source:
      'https://www.ubisoft.com/en-us/game/rainbow-six/siege/news-updates/6kY6b5JByBY3P6vQWWinla/fov-and-input-sensitivity',
  },
  {
    id: 'overwatch2',
    name: 'Overwatch 2',
    yaw: 0.0066,
    // default is the slider maximum: sources disagree on the game's own default (103 or 90).
    fov: { axis: 'horizontal', refAspect: 16 / 9, default: 103, adjustable: true, min: 80, max: 103 },
    source: 'https://www.esportstales.com/overwatch/the-best-fov-field-of-view',
  },
];

export function getGame(id: string): GameDef | undefined {
  return GAMES.find((g) => g.id === id);
}
