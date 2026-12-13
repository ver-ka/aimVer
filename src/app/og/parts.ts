// What the share cards draw alike: the drill and podium colours, over whichever palette a card draws in
// (the profile card its One Dark `theme`, the run card `ICE`), as the site wears them (globals.css's
// --accent, ui.css's `.rk-n`) in palette variables a card cannot read; and a figure split from its unit.

/** A drill's colour on a card: the palette's blue, as ice's accent is (globals.css --accent). */
export function drillInk(p: { blue: string }): string {
  return p.blue;
}

/** The podium's gold, silver and bronze, and the text colour of any other place. */
export interface PodiumPalette {
  yellow: string;
  silver: string;
  orange: string;
  fg: string;
}

/** A rank's colour, as on the boards: gold, silver and bronze for 1 to 3, plain text for any other. */
export function rankColour(rank: number, p: PodiumPalette): string {
  return [p.yellow, p.silver, p.orange][rank - 1] ?? p.fg;
}

/** A figure's number and its unit (`4.82 bits/s`, `81.6%`), so the unit can be drawn smaller. */
export function splitFigure(figure: string): [string, string] {
  const m = /^([\d.]+)\s*(.*)$/.exec(figure);
  return m ? [m[1], m[2]] : [figure, ''];
}
