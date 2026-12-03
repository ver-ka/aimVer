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
  /** The game shows its sens as a percent, and `yaw` is per percent. */
  sensIsPercent?: true;
}

// Fields listed in `provisional` are NOT verified: they rest on community converter sites, community guides
// or search snippets, and some fall below the two-fetched-sources rule (see docs/sens-sources.md). Only the
// unlisted fields have two or more recorded sources, and CS2 alone has a developer-level yaw (Source m_yaw).
// Converter-class sources may copy one another. Details in docs/sens-sources.md.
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
  {
    id: 'apex',
    name: 'Apex Legends',
    // Source (CS:GO) scale, 0.022: measured by Game*Spark (physical 180 deg turns at 800 dpi) and given by converter sites.
    yaw: 0.022,
    // Rendered angle is 70 x cl_fovScale, horizontal at 4:3. The menu slider is NOT that angle except at its
    // default 70 (cl_fovScale 1.0); 110 renders 108.5. The shape cannot express that mapping, so the
    // default is shipped fixed and the slider is not offered.
    fov: { axis: 'horizontal', refAspect: 4 / 3, default: 70, adjustable: false },
    source: 'https://csdb.gg/sensitivity-converter/apex-to-cs2/',
    sources: {
      yaw: [
        'https://www.gamespark.jp/article/2022/07/10/120231.html',
        'https://csdb.gg/sensitivity-converter/apex-to-cs2/',
        'https://steamcommunity.com/app/824270/discussions/0/4910566145630011054',
        'https://sensitivitymatch.com/methodology/',
        'https://en.wikipedia.org/wiki/Apex_Legends',
        'https://totalcsgo.com/commands/myaw',
      ],
      fov: [
        'https://steamcommunity.com/app/1188540/discussions/0/1743392238338896547/',
        'https://www.charlieintel.com/apex-legends/best-fov-setting-for-apex-legends-95971/',
        'https://keymap.io/fov-converter/',
        'https://steamcommunity.com/app/824270/discussions/0/4910566145630011054',
        'https://github.com/Galus/apexlegends/blob/master/autoexec.cfg',
        'https://github.com/240hz/ApexConfigs/blob/master/autoexec.cfg',
      ],
    },
    provisional: ['fov'],
  },
  {
    id: 'fortnite',
    name: 'Fortnite',
    // Per percent of the "Mouse Sensitivity X" slider: enter 7.5 for 7.5%. Equals 0.5555 per unit (100% = 1.0).
    yaw: 0.005555,
    // Base camera fixed at 80 horizontal at 16:9 (vertical about 50.53). The FOV min/max sliders only widen the
    // view while sprinting.
    fov: { axis: 'horizontal', refAspect: 16 / 9, default: 80, adjustable: false },
    source: 'https://senslab.pro/sensitivity/fortnite-to-cs2',
    sources: {
      yaw: [
        'https://senslab.pro/sensitivity/fortnite-to-cs2',
        'https://www.recharge.com/blog/en-gb/mouse-sensitivity-converter-calculator-for-23-fps-games',
        'https://clip.dor.gg/en/blog/fortnite-sensitivity-range',
        'https://sensitivitymatch.com/methodology/',
      ],
      fov: [
        'https://alphares.org/stretched-resolution-fov-fortnite/',
        'https://clip.dor.gg/en/blog/fortnite-sensitivity-range',
        'https://steamcommunity.com/app/518030/discussions/0/1694920442955537787/',
      ],
    },
    provisional: ['yaw', 'fov'],
    sensIsPercent: true,
  },
];

export function getGame(id: string): GameDef | undefined {
  return GAMES.find((g) => g.id === id);
}
