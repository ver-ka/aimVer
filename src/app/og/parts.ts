import type { DrillId } from '../../sim';

// What the share cards draw alike: the drill and podium colours, over whichever palette a card draws in
// (the profile card its One Dark `theme`, the run card `ICE`), as the site wears them (DrillCard's
// DRILL_COLOR, ui.css's `.rk-n`) in palette variables a card cannot read; and a figure split from its unit.

/** The accents the drills wear. */
export interface DrillPalette {
  green: string;
  blue: string;
  yellow: string;
  purple: string;
  cyan: string;
}

/** The podium's gold, silver and bronze, and the text colour of any other place. */
export interface PodiumPalette {
  yellow: string;
  silver: string;
  orange: string;
  fg: string;
}

/** A drill's colour: gridshot green, flicks blue, precision yellow, tracking purple, clusters cyan. */
export function drillColour(drill: DrillId, p: DrillPalette): string {
  const colours: Record<DrillId, string> = { gridshot: p.green, flicks: p.blue, precision: p.yellow, tracking: p.purple, clusters: p.cyan };
  return colours[drill];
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
