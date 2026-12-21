import type { MouseEvent, ReactElement } from 'react';
import type { DrillId } from '../../sim';
import type { Settings } from '../../store';
import { barLabel } from './stage';
import { SKILLS } from './skills';

const DURATIONS: readonly Settings['durationMs'][] = [15000, 30000, 60000];

/** A pointer press leaves focus where it was, so space after a click still starts the drill; Tab focus keeps native space and enter. */
const keepFocus = (e: MouseEvent<HTMLButtonElement>) => e.preventDefault();

/**
 * The home's one bar: the drills by skill (a faint dot between skills), a thin divider, then the lengths.
 * The chosen drill and length wear the accent; the row wraps, centred, on a narrow screen.
 */
export function DrillBar({
  drill,
  durationMs,
  onDrill,
  onDuration,
}: {
  drill: DrillId;
  durationMs: number | undefined;
  onDrill: (d: DrillId) => void;
  onDuration: (ms: Settings['durationMs']) => void;
}): ReactElement {
  return (
    <div className="dbar" data-testid="drill-bar">
      <div className="dbar-drills" role="group" aria-label="drill">
        {SKILLS.map((skill, i) => (
          <span key={skill.label} className="dbar-skill">
            {i > 0 && (
              <span className="dbar-dot" aria-hidden="true">
                ·
              </span>
            )}
            {skill.drills.map((d) => (
              <button key={d} type="button" data-testid={`bar-drill-${d}`} aria-pressed={d === drill} onMouseDown={keepFocus} onClick={() => onDrill(d)}>
                {barLabel(d)}
              </button>
            ))}
          </span>
        ))}
      </div>
      <span className="dbar-rule" aria-hidden="true" />
      <div className="dbar-lengths" role="group" aria-label="duration">
        {DURATIONS.map((d) => (
          <button key={d} type="button" aria-pressed={d === durationMs} onMouseDown={keepFocus} onClick={() => onDuration(d)}>
            {d / 1000}
          </button>
        ))}
      </div>
    </div>
  );
}
