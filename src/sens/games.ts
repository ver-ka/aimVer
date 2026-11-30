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
  /** Primary reference URL for this game. The full per-field lists are in `sources` and docs/sens-sources.md. */
  source: string;
  /** Source URLs recorded for each field. */
  sources: { yaw: string[]; fov: string[] };
  /** Fields not yet verified to the two-source standard. See "Provisional values awaiting verification" in docs/sens-sources.md. */
  provisional?: readonly ('yaw' | 'fov')[];
}

// Fields listed in `provisional` are NOT verified to the two-source standard: their yaw rests only on
// community converter sites, or (Overwatch 2 fov) the default is unverified. Everything else has two or
// more sources per field. Details in docs/sens-sources.md.
export const GAMES: readonly GameDef[] = [
  {
    id: 'valorant',
    name: 'Valorant',
    yaw: 0.07,
    fov: { axis: 'horizontal', refAspect: 16 / 9, default: 103, adjustable: false },
    source: 'https://csdb.gg/sensitivity-converter/valorant-to-cs2/',
    sources: {
      yaw: [
        'https://csdb.gg/sensitivity-converter/valorant-to-cs2/',
        'https://calcbee.pages.dev/calculators/gaming/fps/sensitivity-converter',
        'https://www.miniwebtool.com/game-sensitivity-converter/',
      ],
      fov: [
        'https://www.switchbladegaming.com/game-settings/best-fov-settings-explained/',
        'https://www.positioniseverything.net/best-fov-for-1920x1080/',
        'https://steamcommunity.com/app/1421020/discussions/0/3133919455870334349',
      ],
    },
    provisional: ['yaw'],
  },
  {
    id: 'cs2',
    name: 'Counter-Strike 2',
    yaw: 0.022,
    fov: { axis: 'horizontal', refAspect: 4 / 3, default: 90, adjustable: false },
    source: 'https://totalcsgo.com/commands/myaw',
    sources: {
      yaw: [
        'https://totalcsgo.com/commands/myaw',
        'https://csdb.gg/sensitivity-converter/valorant-to-cs2/',
      ],
      fov: [
        'https://csdb.gg/de/resolution-calculator/',
        'https://www.switchbladegaming.com/game-settings/best-fov-settings-explained/',
        'https://steamcommunity.com/app/730/discussions/0/4031349576207736760',
      ],
    },
  },
  {
    id: 'siege',
    name: 'Rainbow Six Siege',
    // Slider value times 0.00572957795, with MouseSensitivityMultiplierUnit at its 0.02 default.
    yaw: 0.00572957795,
    fov: { axis: 'vertical', refAspect: 16 / 9, default: 60, adjustable: true, min: 60, max: 90 },
    source:
      'https://www.ubisoft.com/en-us/game/rainbow-six/siege/news-updates/6kY6b5JByBY3P6vQWWinla/fov-and-input-sensitivity',
    sources: {
      yaw: [
        'https://csdb.gg/sensitivity-converter/siege-to-cs2/',
        'https://www.miniwebtool.com/game-sensitivity-converter/',
      ],
      fov: [
        'https://www.ubisoft.com/en-us/game/rainbow-six/siege/news-updates/6kY6b5JByBY3P6vQWWinla/fov-and-input-sensitivity',
        'https://www.ubisoft.com/en-us/game/rainbow-six/siege/news-updates/3IMlDGlaRFgdvQNq3BOSFv',
        'https://www.esportstales.com/rainbow-six-siege/the-best-fov-field-of-view',
        'https://siege.gg/news/how-to-change-fov-in-rainbow-six-siege',
      ],
    },
    provisional: ['yaw'],
  },
  {
    id: 'overwatch2',
    name: 'Overwatch 2',
    yaw: 0.0066,
    // default is the slider maximum: sources disagree on the game's own default (103 or 90).
    fov: { axis: 'horizontal', refAspect: 16 / 9, default: 103, adjustable: true, min: 80, max: 103 },
    source: 'https://www.esportstales.com/overwatch/the-best-fov-field-of-view',
    sources: {
      yaw: [
        'https://csdb.gg/sensitivity-converter/overwatch-2-to-cs2/',
        'https://calcbee.pages.dev/calculators/gaming/fps/sensitivity-converter',
      ],
      fov: [
        'https://www.esportstales.com/overwatch/the-best-fov-field-of-view',
        'https://www.switchbladegaming.com/game-settings/best-fov-settings-explained/',
        'https://itechhacks.com/change-field-of-view-fov-in-overwatch-2/',
      ],
    },
    provisional: ['yaw', 'fov'],
  },
];

export function getGame(id: string): GameDef | undefined {
  return GAMES.find((g) => g.id === id);
}
