'use client';

import { useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { heatmapMonths, type HeatCell } from '../logic';

/**
 * Runs per UTC day over the last 52 weeks, a column per week (Monday on top), five shades. Hovering
 * a day shows its date and runs in the corner where the year's total sits.
 */
export function Heatmap({ cells }: { cells: readonly HeatCell[] }): ReactElement {
  const [on, setOn] = useState<HeatCell | null>(null);
  const total = cells.reduce((t, c) => t + c.runs, 0);
  const months = heatmapMonths(cells);
  const box = useRef<HTMLDivElement>(null);
  // On a narrow screen the year scrolls sideways inside its box: open on the latest weeks, and go
  // back to them when the box changes width.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const toEnd = () => {
      el.scrollLeft = el.scrollWidth;
    };
    toEnd();
    const ro = new ResizeObserver(toEnd);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <section className="pf-activity" data-testid="profile-activity">
      <div className="pf-hrow">
        <h2 className="pf-h">activity</h2>
        <span className="pf-readout" data-testid="heatmap-readout">
          {on === null ? (
            <>
              <b>{total}</b> runs
            </>
          ) : (
            <>
              {on.day} <b>{on.runs}</b> {on.runs === 1 ? 'run' : 'runs'}
            </>
          )}
        </span>
      </div>
      <div className="pf-heat" ref={box}>
        <div className="pf-heatin">
          <div className="pf-months" aria-hidden="true">
            {months.map((m) => (
              <span key={m.col} style={{ gridColumn: m.col + 1 }}>
                {m.label}
              </span>
            ))}
          </div>
          <div className="pf-days" role="img" aria-label="activity" onPointerLeave={() => setOn(null)}>
            {cells.map((c) => (
              <span
                key={c.day}
                className={`pf-d pf-l${c.level}`}
                data-testid="heatmap-day"
                style={{ gridColumn: c.col + 1, gridRow: c.row + 1 }}
                onPointerEnter={() => setOn(c)}
              />
            ))}
          </div>
        </div>
      </div>
      <div className="pf-legend" aria-hidden="true">
        <span>less</span>
        {[0, 1, 2, 3, 4].map((l) => (
          <span key={l} className={`pf-d pf-l${l}`} />
        ))}
        <span>more</span>
      </div>
    </section>
  );
}
